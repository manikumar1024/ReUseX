import crypto from 'crypto';
import { Router, Response } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { query, withTransaction } from '../config/database';
import { authenticate, AuthRequest, requireVerifiedMember } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { validateUuidParam } from '../middleware/validate';
import { calculateLoanReuseImpact } from '../services/sustainabilityService';

const router = Router();

const LoanActionSchema = z.object({
  action: z.enum(['approve', 'reject', 'reserve', 'cancel', 'expire']),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const HandoverSchema = z.object({
  qr_code: z.string().trim().min(8, 'Verification code is required').max(200),
});

const ReturnSchema = z.object({
  qr_code: z.string().trim().min(8, 'Verification code is required').max(200),
  condition_note: z.string().trim().max(1000).optional().nullable(),
});

const ACTIVE_CONTACT_STATES = new Set(['approved', 'reserved', 'active', 'return_requested', 'overdue']);

function sanitizeLoanRowForViewer(row: Record<string, unknown>, viewerId: string) {
  const isBorrower = row.borrower_id === viewerId;
  const isOwner = row.owner_id === viewerId;
  const showContact = ACTIVE_CONTACT_STATES.has(String(row.status));

  return {
    ...row,
    // Handover & return QR tokens are held by the borrower and verified/scanned by the owner
    qr_handover_code: isBorrower ? row.qr_handover_code : undefined,
    qr_return_code: isBorrower ? row.qr_return_code : undefined,
    // Hide private emails/phones until request is approved
    borrower_email: showContact && isOwner ? row.borrower_email : undefined,
    borrower_contact: showContact && isOwner ? row.borrower_contact : undefined,
    owner_email: showContact && isBorrower ? row.owner_email : undefined,
    owner_contact: showContact && isBorrower ? row.owner_contact : undefined,
  };
}

// Mark overdue loans automatically for this user's campus scope and send deduplicated notifications
async function syncOverdueLoans(institutionId: string | null) {
  if (!institutionId) return;
  const overdueRes = await query<{
    id: string;
    borrower_id: string;
    owner_id: string;
    resource_title: string;
    overdue_reminder_sent: boolean;
  }>(
    `UPDATE loans l
     SET status = 'overdue', updated_at = NOW()
     FROM resources r
     WHERE l.resource_id = r.id
       AND l.institution_id = $1
       AND l.status = 'active'
       AND l.requested_until IS NOT NULL
       AND l.requested_until < CURRENT_DATE
     RETURNING l.id, l.borrower_id, l.owner_id, r.title AS resource_title, l.overdue_reminder_sent`,
    [institutionId]
  );

  for (const row of overdueRes.rows) {
    if (!row.overdue_reminder_sent) {
      await query('UPDATE loans SET overdue_reminder_sent = true WHERE id = $1', [row.id]);
      await query(
        `INSERT INTO notifications (user_id, type, title, message, data)
         VALUES ($1, 'overdue_resource', 'Overdue Resource Return', $2, $3)`,
        [
          row.borrower_id,
          `Your borrowed item "${row.resource_title}" is past its return date. Please arrange return immediately.`,
          JSON.stringify({ loan_id: row.id }),
        ]
      ).catch(() => {});
      await query(
        `INSERT INTO notifications (user_id, type, title, message, data)
         VALUES ($1, 'overdue_resource', 'Loan Overdue Notice', $2, $3)`,
        [
          row.owner_id,
          `Loan for "${row.resource_title}" is now overdue.`,
          JSON.stringify({ loan_id: row.id }),
        ]
      ).catch(() => {});
    }
  }
}

// GET /api/loans
router.get('/', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  await syncOverdueLoans(req.user!.institution_id).catch(() => {});

  const { type = 'borrowing', status } = req.query as { type?: string; status?: string };

  let userFilter = 'l.borrower_id = $1';
  if (type === 'lending') {
    userFilter = 'l.owner_id = $1';
  } else if (type === 'all') {
    userFilter = '(l.borrower_id = $1 OR l.owner_id = $1)';
  }

  const params: unknown[] = [req.user!.id];
  const validStatuses = ['requested', 'approved', 'reserved', 'rejected', 'active', 'return_requested', 'returned', 'overdue', 'cancelled', 'expired'];
  let statusClause = '';
  if (status && validStatuses.includes(status)) {
    params.push(status);
    statusClause = `AND l.status = $${params.length}`;
  }

  const result = await query(
    `SELECT l.*,
            r.title AS resource_title, r.condition, r.location, r.building, r.mode,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS resource_image,
            borrower.name AS borrower_name, borrower.email AS borrower_email, borrower.contact_number AS borrower_contact,
            owner.name AS owner_name, owner.email AS owner_email, owner.contact_number AS owner_contact
     FROM loans l
     JOIN resources r ON r.id = l.resource_id
     JOIN users borrower ON borrower.id = l.borrower_id
     JOIN users owner ON owner.id = l.owner_id
     WHERE ${userFilter}
       ${statusClause}
     ORDER BY l.created_at DESC`,
    params
  );

  res.json({
    loans: result.rows.map((row) => sanitizeLoanRowForViewer(row, req.user!.id)),
  });
}));

// GET /api/loans/:id
router.get('/:id', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const result = await query(
    `SELECT l.*,
            r.title AS resource_title, r.description AS resource_description,
            r.condition, r.location, r.building, r.mode,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS resource_image,
            borrower.name AS borrower_name, borrower.email AS borrower_email, borrower.contact_number AS borrower_contact,
            owner.name AS owner_name, owner.email AS owner_email, owner.contact_number AS owner_contact
     FROM loans l
     JOIN resources r ON r.id = l.resource_id
     JOIN users borrower ON borrower.id = l.borrower_id
     JOIN users owner ON owner.id = l.owner_id
     WHERE l.id = $1 AND (l.borrower_id = $2 OR l.owner_id = $2)`,
    [id, req.user!.id]
  );

  if (!result.rows[0]) {
    throw createError('Loan not found', 404, 'LOAN_NOT_FOUND');
  }

  res.json({ loan: sanitizeLoanRowForViewer(result.rows[0], req.user!.id) });
}));

// PATCH /api/loans/:id — state machine transitions (approve, reject, reserve, cancel, expire)
router.patch('/:id', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = LoanActionSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }
  const { action, notes } = parsed.data;

  const responsePayload = await withTransaction(async (client) => {
    const loanRes = await client.query<{
      id: string;
      resource_id: string;
      borrower_id: string;
      owner_id: string;
      institution_id: string;
      status: string;
      quantity: number;
      resource_title: string;
      available_quantity: number;
      total_quantity: number;
      resource_status: string;
    }>(
      `SELECT l.*, r.title AS resource_title, r.available_quantity, r.quantity AS total_quantity, r.status AS resource_status
       FROM loans l
       JOIN resources r ON r.id = l.resource_id
       WHERE l.id = $1
       FOR UPDATE OF l, r`,
      [id]
    );

    const loan = loanRes.rows[0];
    if (!loan) {
      throw createError('Loan not found', 404, 'LOAN_NOT_FOUND');
    }

    const isOwner = loan.owner_id === req.user!.id;
    const isBorrower = loan.borrower_id === req.user!.id;
    const isCampusManager = ['campus_admin', 'department_admin', 'lab_manager'].includes(req.user!.role)
      && loan.institution_id === req.user!.institution_id;

    switch (action) {
      case 'approve': {
        if (!isOwner && !isCampusManager) {
          throw createError('Only the resource owner or authorized campus manager can approve requests', 403, 'INSUFFICIENT_PERMISSIONS');
        }
        if (loan.status !== 'requested') {
          throw createError(`Cannot approve a loan in "${loan.status}" status`, 400, 'INVALID_STATE_TRANSITION');
        }
        if (loan.resource_status === 'retired' || loan.resource_status === 'under_review') {
          throw createError('Cannot approve a loan for an inactive or moderated resource', 409, 'RESOURCE_UNAVAILABLE');
        }
        if (loan.available_quantity < loan.quantity) {
          throw createError(
            `Insufficient stock to approve (${loan.available_quantity} available, ${loan.quantity} requested)`,
            409,
            'INSUFFICIENT_INVENTORY'
          );
        }

        const handoverCode = crypto.randomBytes(24).toString('hex');
        const handoverQr = await QRCode.toDataURL(
          JSON.stringify({ type: 'handover', loan_id: id, code: handoverCode, resource_id: loan.resource_id })
        );

        const nextAvailable = loan.available_quantity - loan.quantity;
        await client.query(
          `UPDATE resources
           SET available_quantity = $1,
               status = CASE WHEN $1 = 0 THEN 'reserved' ELSE status END,
               updated_at = NOW()
           WHERE id = $2`,
          [nextAvailable, loan.resource_id]
        );

        await client.query(
          `UPDATE loans
           SET status = 'approved',
               owner_notes = COALESCE($1, owner_notes),
               qr_handover_code = $2,
               approved_at = NOW(),
               reserved_until = NOW() + INTERVAL '48 hours',
               updated_at = NOW()
           WHERE id = $3`,
          [notes || null, handoverCode, id]
        );

        await client.query(
          `INSERT INTO qr_codes (resource_id, loan_id, code, type, data, expires_at)
           VALUES ($1, $2, $3, 'handover', $4, NOW() + INTERVAL '48 hours')`,
          [loan.resource_id, id, handoverCode, JSON.stringify({ qr_image: handoverQr })]
        );

        await client.query(
          `INSERT INTO notifications (user_id, type, title, message, data)
           VALUES ($1, 'request_approved', 'Request Approved', $2, $3)`,
          [
            loan.borrower_id,
            `Your request for "${loan.resource_title}" has been approved! Show your handover QR code at pickup within 48 hours.`,
            JSON.stringify({ loan_id: id }),
          ]
        );

        return { message: 'Request approved and inventory reserved', status: 'approved' };
      }

      case 'reserve': {
        if (!isOwner && !isBorrower && !isCampusManager) {
          throw createError('Not authorized', 403, 'INSUFFICIENT_PERMISSIONS');
        }
        if (loan.status !== 'approved') {
          throw createError(`Only approved loans can be marked reserved (current: ${loan.status})`, 400, 'INVALID_STATE_TRANSITION');
        }
        await client.query(
          `UPDATE loans SET status = 'reserved', updated_at = NOW() WHERE id = $1`,
          [id]
        );
        return { message: 'Pickup reservation confirmed', status: 'reserved' };
      }

      case 'reject': {
        if (!isOwner && !isCampusManager) {
          throw createError('Only the resource owner or authorized campus manager can reject requests', 403, 'INSUFFICIENT_PERMISSIONS');
        }
        if (loan.status !== 'requested') {
          throw createError(`Cannot reject a loan in "${loan.status}" status`, 400, 'INVALID_STATE_TRANSITION');
        }
        await client.query(
          `UPDATE loans SET status = 'rejected', owner_notes = COALESCE($1, owner_notes), updated_at = NOW() WHERE id = $2`,
          [notes || null, id]
        );
        await client.query(
          `INSERT INTO notifications (user_id, type, title, message, data)
           VALUES ($1, 'request_rejected', 'Request Declined', $2, $3)`,
          [
            loan.borrower_id,
            `Your request for "${loan.resource_title}" was declined.${notes ? ' Reason: ' + notes : ''}`,
            JSON.stringify({ loan_id: id }),
          ]
        );
        return { message: 'Request rejected', status: 'rejected' };
      }

      case 'cancel':
      case 'expire': {
        if (action === 'cancel' && !isBorrower && !isOwner && !isCampusManager) {
          throw createError('Not authorized to cancel this loan', 403, 'INSUFFICIENT_PERMISSIONS');
        }
        if (action === 'expire' && !isOwner && !isCampusManager) {
          throw createError('Only owner or campus manager can expire an uncollected reservation', 403, 'INSUFFICIENT_PERMISSIONS');
        }
        if (!['requested', 'approved', 'reserved'].includes(loan.status)) {
          throw createError(`Cannot ${action} a loan in "${loan.status}" status`, 400, 'INVALID_STATE_TRANSITION');
        }

        const wasReserved = ['approved', 'reserved'].includes(loan.status);
        if (wasReserved) {
          const restored = Math.min(loan.total_quantity, loan.available_quantity + loan.quantity);
          await client.query(
            `UPDATE resources
             SET available_quantity = $1,
                 status = CASE WHEN status IN ('reserved','borrowed') AND $1 > 0 THEN 'available' ELSE status END,
                 updated_at = NOW()
             WHERE id = $2`,
            [restored, loan.resource_id]
          );
          await client.query(
            "UPDATE qr_codes SET used_at = NOW() WHERE loan_id = $1 AND type = 'handover' AND used_at IS NULL",
            [id]
          );
        }

        const nextStatus = action === 'expire' ? 'expired' : 'cancelled';
        await client.query(
          `UPDATE loans
           SET status = $1,
               expired_at = CASE WHEN $1 = 'expired' THEN NOW() ELSE expired_at END,
               updated_at = NOW()
           WHERE id = $2`,
          [nextStatus, id]
        );

        const notifyTarget = isBorrower ? loan.owner_id : loan.borrower_id;
        await client.query(
          `INSERT INTO notifications (user_id, type, title, message, data)
           VALUES ($1, 'loan_cancelled', $2, $3, $4)`,
          [
            notifyTarget,
            nextStatus === 'expired' ? 'Reservation Expired' : 'Request Cancelled',
            `The request for "${loan.resource_title}" is now ${nextStatus}.`,
            JSON.stringify({ loan_id: id }),
          ]
        );

        return { message: `Loan ${nextStatus}`, status: nextStatus };
      }
    }
  });

  res.json(responsePayload);
}));

// POST /api/loans/:id/handover — QR handover verification (approved/reserved -> active)
router.post('/:id/handover', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = HandoverSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }
  const { qr_code } = parsed.data;

  await withTransaction(async (client) => {
    const loanRes = await client.query<{
      id: string;
      resource_id: string;
      borrower_id: string;
      owner_id: string;
      institution_id: string;
      status: string;
      quantity: number;
      qr_handover_code: string | null;
      resource_title: string;
      available_quantity: number;
    }>(
      `SELECT l.*, r.title AS resource_title, r.available_quantity
       FROM loans l
       JOIN resources r ON r.id = l.resource_id
       WHERE l.id = $1
       FOR UPDATE OF l, r`,
      [id]
    );

    const loan = loanRes.rows[0];
    if (!loan || !['approved', 'reserved'].includes(loan.status)) {
      throw createError('Loan not found or not awaiting handover', 400, 'INVALID_STATE_TRANSITION');
    }

    const isOwner = loan.owner_id === req.user!.id;
    const isCampusManager = ['campus_admin', 'department_admin', 'lab_manager'].includes(req.user!.role)
      && loan.institution_id === req.user!.institution_id;

    if (!isOwner && !isCampusManager) {
      throw createError('Only the resource owner or authorized lab/campus manager can verify physical handover', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const qrRes = await client.query<{ id: string; used_at: Date | null; expires_at: Date | null }>(
      `SELECT id, used_at, expires_at
       FROM qr_codes
       WHERE loan_id = $1 AND type = 'handover' AND code = $2
       FOR UPDATE`,
      [id, qr_code]
    );
    const qrRow = qrRes.rows[0];
    if (!qrRow || loan.qr_handover_code !== qr_code) {
      throw createError('Invalid handover verification code', 400, 'INVALID_QR_CODE');
    }
    if (qrRow.used_at) {
      throw createError('This handover QR code has already been used', 409, 'QR_ALREADY_USED');
    }
    if (qrRow.expires_at && new Date(qrRow.expires_at) < new Date()) {
      throw createError('This handover QR code has expired. Please re-approve or cancel the request.', 410, 'QR_EXPIRED');
    }

    await client.query('UPDATE qr_codes SET used_at = NOW() WHERE id = $1', [qrRow.id]);

    const returnCode = crypto.randomBytes(24).toString('hex');
    const returnQr = await QRCode.toDataURL(
      JSON.stringify({ type: 'return', loan_id: id, code: returnCode })
    );

    await client.query(
      `UPDATE loans
       SET status = 'active',
           actual_start = NOW(),
           handover_verified_at = NOW(),
           qr_return_code = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [returnCode, id]
    );

    await client.query(
      `UPDATE resources
       SET status = CASE WHEN available_quantity = 0 THEN 'borrowed' ELSE status END,
           updated_at = NOW()
       WHERE id = $1`,
      [loan.resource_id]
    );

    await client.query(
      `INSERT INTO qr_codes (resource_id, loan_id, code, type, data, expires_at)
       VALUES ($1, $2, $3, 'return', $4, NOW() + INTERVAL '180 days')`,
      [loan.resource_id, id, returnCode, JSON.stringify({ qr_image: returnQr })]
    );

    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'handover_confirmed', 'Handover Confirmed', $2, $3)`,
      [
        loan.borrower_id,
        `Handover confirmed for "${loan.resource_title}". Keep your return code handy when returning the item.`,
        JSON.stringify({ loan_id: id }),
      ]
    );
  });

  res.json({ message: 'Handover verified. Loan is now active.' });
}));

// POST /api/loans/:id/return-request — borrower initiates return
router.post('/:id/return-request', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  await withTransaction(async (client) => {
    const loanRes = await client.query<{
      id: string;
      borrower_id: string;
      owner_id: string;
      status: string;
      resource_title: string;
    }>(
      `SELECT l.id, l.borrower_id, l.owner_id, l.status, r.title AS resource_title
       FROM loans l JOIN resources r ON r.id = l.resource_id
       WHERE l.id = $1 FOR UPDATE OF l`,
      [id]
    );

    const loan = loanRes.rows[0];
    if (!loan) {
      throw createError('Loan not found', 404, 'LOAN_NOT_FOUND');
    }
    if (loan.borrower_id !== req.user!.id) {
      throw createError('Only the borrower can initiate a return request', 403, 'INSUFFICIENT_PERMISSIONS');
    }
    if (!['active', 'overdue'].includes(loan.status)) {
      throw createError(`Cannot request return from "${loan.status}" status`, 400, 'INVALID_STATE_TRANSITION');
    }

    await client.query(
      "UPDATE loans SET status = 'return_requested', return_requested_at = NOW(), updated_at = NOW() WHERE id = $1",
      [id]
    );

    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'return_requested', 'Return Initiated', $2, $3)`,
      [
        loan.owner_id,
        `Borrower initiated return for "${loan.resource_title}". Verify their return QR code when receiving the item.`,
        JSON.stringify({ loan_id: id }),
      ]
    );
  });

  res.json({ message: 'Return requested. Show your return QR code to the owner when handing the item back.', status: 'return_requested' });
}));

// POST /api/loans/:id/return — QR return verification (active/overdue/return_requested -> returned)
router.post('/:id/return', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = ReturnSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }
  const { qr_code, condition_note } = parsed.data;

  await withTransaction(async (client) => {
    const loanRes = await client.query<{
      id: string;
      resource_id: string;
      borrower_id: string;
      owner_id: string;
      institution_id: string;
      status: string;
      quantity: number;
      qr_return_code: string | null;
      resource_title: string;
      total_quantity: number;
      available_quantity: number;
      resource_status: string;
      resource_price: string | null;
      department_id: string | null;
      category_slug: string | null;
    }>(
      `SELECT l.*, r.title AS resource_title, r.quantity AS total_quantity,
              r.available_quantity, r.status AS resource_status, r.price AS resource_price,
              r.department_id, rc.slug AS category_slug
       FROM loans l
       JOIN resources r ON r.id = l.resource_id
       LEFT JOIN resource_categories rc ON rc.id = r.category_id
       WHERE l.id = $1
       FOR UPDATE OF l, r`,
      [id]
    );

    const loan = loanRes.rows[0];
    if (!loan || !['active', 'overdue', 'return_requested'].includes(loan.status)) {
      throw createError('Loan not found or not eligible for return', 400, 'INVALID_STATE_TRANSITION');
    }

    const isOwner = loan.owner_id === req.user!.id;
    const isCampusManager = ['campus_admin', 'department_admin', 'lab_manager'].includes(req.user!.role)
      && loan.institution_id === req.user!.institution_id;

    if (!isOwner && !isCampusManager) {
      throw createError('Only the resource owner or authorized campus manager can confirm return', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const qrRes = await client.query<{ id: string; used_at: Date | null; expires_at: Date | null }>(
      `SELECT id, used_at, expires_at
       FROM qr_codes
       WHERE loan_id = $1 AND type = 'return' AND code = $2
       FOR UPDATE`,
      [id, qr_code]
    );
    const qrRow = qrRes.rows[0];
    if (!qrRow || loan.qr_return_code !== qr_code) {
      throw createError('Invalid return verification code', 400, 'INVALID_QR_CODE');
    }
    if (qrRow.used_at) {
      throw createError('This return QR code has already been used', 409, 'QR_ALREADY_USED');
    }
    if (qrRow.expires_at && new Date(qrRow.expires_at) < new Date()) {
      throw createError('This return QR code has expired', 410, 'QR_EXPIRED');
    }

    await client.query('UPDATE qr_codes SET used_at = NOW() WHERE id = $1', [qrRow.id]);

    const wasOverdue = loan.status === 'overdue';

    await client.query(
      `UPDATE loans
       SET status = 'returned',
           actual_end = NOW(),
           return_verified_at = NOW(),
           owner_notes = COALESCE($1, owner_notes),
           updated_at = NOW()
       WHERE id = $2`,
      [condition_note || null, id]
    );

    // Clamp restored quantity safely to total quantity
    const restoredAvailable = Math.min(loan.total_quantity, loan.available_quantity + loan.quantity);
    await client.query(
      `UPDATE resources
       SET available_quantity = $1,
           status = CASE
             WHEN status IN ('borrowed', 'reserved') AND $1 > 0 THEN 'available'
             ELSE status
           END,
           borrow_count = borrow_count + 1,
           last_borrowed_at = NOW(),
           updated_at = NOW()
       WHERE id = $2`,
      [restoredAvailable, loan.resource_id]
    );

    await client.query(
      `UPDATE users
       SET total_loans = total_loans + 1,
           successful_returns = successful_returns + $1,
           updated_at = NOW()
       WHERE id = $2`,
      [wasOverdue ? 0 : 1, loan.borrower_id]
    );

    // Credible category-based impact calculation with DB unique index preventing double-counting
    const impact = calculateLoanReuseImpact({
      categorySlug: loan.category_slug,
      quantity: loan.quantity,
      listingPrice: loan.resource_price,
    });

    await client.query(
      `INSERT INTO impact_records (
         loan_id, resource_id, user_id, department_id, type,
         estimated_value, estimated_co2_kg, estimated_material_kg,
         measurement_type, assumption_source
       )
       VALUES ($1,$2,$3,$4,'reuse',$5,$6,$7,$8,$9)
       ON CONFLICT (loan_id) WHERE loan_id IS NOT NULL DO NOTHING`,
      [
        id,
        loan.resource_id,
        loan.borrower_id,
        loan.department_id,
        impact.estimatedValueInr,
        impact.estimatedCo2Kg,
        impact.estimatedMaterialKg,
        impact.measurementType,
        impact.assumptionSource,
      ]
    );

    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'resource_returned', 'Return Confirmed', $2, $3)`,
      [
        loan.borrower_id,
        `Return of "${loan.resource_title}" has been confirmed. Thank you for reusing on campus!`,
        JSON.stringify({ loan_id: id }),
      ]
    );
  });

  res.json({ message: 'Return verified successfully! Thank you for using ReUseX.' });
}));

export { router as loanRoutes };
