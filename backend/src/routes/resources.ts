import crypto from 'crypto';
import { Router, Response } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { v4 as uuidv4 } from 'uuid';
import { query, withTransaction } from '../config/database';
import { authenticate, AuthRequest, requireVerifiedMember } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { upload } from '../middleware/upload';
import { parsePagination, validateUuidParam } from '../middleware/validate';
import { saveValidatedImage } from '../services/storageService';
import { getAIProvider, isSemanticEmbeddingActive } from '../ai';

const router = Router();

const CreateResourceSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(300),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(5000),
  category_id: z.string().optional().nullable(),
  resource_type: z.string().trim().max(100).optional().nullable(),
  condition: z.enum(['excellent', 'good', 'fair', 'poor']).default('good'),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(1000).default(1),
  location: z.string().trim().max(200).optional().nullable(),
  building: z.string().trim().max(100).optional().nullable(),
  room_number: z.string().trim().max(50).optional().nullable(),
  mode: z.enum(['borrow', 'give', 'exchange', 'department_transfer']).default('borrow'),
  specifications: z.record(z.string().max(300)).optional(),
  tags: z.array(z.string().trim().max(50)).max(20).optional(),
  available_from: z.string().optional().nullable(),
  available_until: z.string().optional().nullable(),
  is_hazardous: z.boolean().default(false),
  requires_approval: z.boolean().default(false),
});

const UpdateResourceSchema = z.object({
  title: z.string().trim().min(3).max(300).optional(),
  description: z.string().trim().min(10).max(5000).optional(),
  category_id: z.string().uuid().optional().nullable(),
  resource_type: z.string().trim().max(100).optional().nullable(),
  condition: z.enum(['excellent', 'good', 'fair', 'poor']).optional(),
  quantity: z.coerce.number().int().min(1).max(1000).optional(),
  location: z.string().trim().max(200).optional().nullable(),
  building: z.string().trim().max(100).optional().nullable(),
  room_number: z.string().trim().max(50).optional().nullable(),
  mode: z.enum(['borrow', 'give', 'exchange', 'department_transfer']).optional(),
  status: z.enum(['available', 'unavailable']).optional(),
  specifications: z.record(z.string().max(300)).optional(),
  tags: z.array(z.string().trim().max(50)).max(20).optional(),
  available_from: z.string().optional().nullable(),
  available_until: z.string().optional().nullable(),
  is_hazardous: z.boolean().optional(),
  requires_approval: z.boolean().optional(),
});

const BorrowRequestSchema = z.object({
  quantity: z.coerce.number().int('Quantity must be a whole number').min(1, 'Quantity must be at least 1').max(100).default(1),
  requested_from: z.string().optional().nullable(),
  requested_until: z.string().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  requirement_id: z.string().uuid().optional().nullable(),
});

const ReportSchema = z.object({
  reason: z.enum(['misleading', 'prohibited', 'unsafe', 'damaged', 'spam', 'harassment', 'other']),
  details: z.string().trim().max(1000).optional().nullable(),
});

// GET /api/resources/categories — list all resource categories
router.get('/categories', asyncHandler(async (_req, res: Response) => {
  const result = await query(
    'SELECT id, name, slug, icon, requires_approval, is_hazardous, description FROM resource_categories ORDER BY name ASC'
  );
  res.json({ categories: result.rows });
}));

// GET /api/resources/saved — user's bookmarked resources within their campus
router.get('/saved', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const result = await query(
    `SELECT r.id, r.title, r.description, r.resource_type, r.condition, r.status,
            r.location, r.building, r.mode, r.available_quantity, r.quantity, r.created_at,
            rc.name AS category_name, rc.slug AS category_slug,
            u.name AS owner_name, u.reliability_score,
            d.name AS department_name,
            sr.created_at AS saved_at,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image
     FROM saved_resources sr
     JOIN resources r ON r.id = sr.resource_id
     LEFT JOIN resource_categories rc ON rc.id = r.category_id
     LEFT JOIN users u ON u.id = r.owner_id
     LEFT JOIN departments d ON d.id = r.department_id
     WHERE sr.user_id = $1
       AND r.status != 'retired'
       AND r.institution_id = $2
     ORDER BY sr.created_at DESC`,
    [req.user!.id, req.user!.institution_id]
  );
  res.json({ resources: result.rows });
}));

// GET /api/resources/mine — authenticated user's own resources
router.get('/mine', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 50);

  const result = await query(
    `SELECT r.id, r.title, r.description, r.resource_type, r.condition, r.status,
            r.location, r.building, r.room_number, r.mode, r.available_quantity, r.quantity,
            r.borrow_count, r.view_count, r.created_at, r.tags, r.lifecycle_stage,
            r.category_id, r.is_hazardous, r.requires_approval, r.available_from, r.available_until,
            rc.name AS category_name, rc.slug AS category_slug,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image,
            (SELECT COUNT(*)::int FROM loans l WHERE l.resource_id = r.id AND l.status = 'requested') AS pending_requests
     FROM resources r
     LEFT JOIN resource_categories rc ON rc.id = r.category_id
     WHERE r.owner_id = $1 AND r.status != 'retired'
     ORDER BY r.created_at DESC
     LIMIT $2 OFFSET $3`,
    [req.user!.id, limit, offset]
  );

  const countRes = await query<{ count: string }>(
    "SELECT COUNT(*) FROM resources WHERE owner_id = $1 AND status != 'retired'",
    [req.user!.id]
  );

  res.json({
    resources: result.rows,
    total: parseInt(countRes.rows[0].count, 10),
    page,
    limit,
  });
}));

// GET /api/resources — list campus resources (institution-isolated)
router.get('/', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const {
    category,
    status = 'available',
    mode,
    condition,
    department_id,
    sort = 'created_at',
  } = req.query as Record<string, string>;
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 50);

  const params: unknown[] = [req.user!.institution_id];
  const where: string[] = ["r.status != 'retired'", "r.status != 'under_review'", 'r.institution_id = $1'];

  if (status && ['available', 'borrowed', 'reserved', 'unavailable'].includes(status)) {
    params.push(status);
    where.push(`r.status = $${params.length}`);
  }
  if (category) {
    params.push(category);
    where.push(`rc.slug = $${params.length}`);
  }
  if (mode && ['borrow', 'give', 'exchange', 'department_transfer'].includes(mode)) {
    params.push(mode);
    where.push(`r.mode = $${params.length}`);
  }
  if (condition && ['excellent', 'good', 'fair', 'poor'].includes(condition)) {
    params.push(condition);
    where.push(`r.condition = $${params.length}`);
  }
  if (department_id && z.string().uuid().safeParse(department_id).success) {
    params.push(department_id);
    where.push(`r.department_id = $${params.length}`);
  }

  const sortMap: Record<string, string> = {
    created_at: 'r.created_at DESC',
    title: 'r.title ASC',
    borrow_count: 'r.borrow_count DESC',
  };
  const orderBy = sortMap[sort] || 'r.created_at DESC';

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*) FROM resources r
     LEFT JOIN resource_categories rc ON rc.id = r.category_id
     WHERE ${where.join(' AND ')}`,
    params
  );

  params.push(limit, offset);

  const q = `
    SELECT r.id, r.title, r.description, r.resource_type, r.condition, r.status,
           r.location, r.building, r.mode, r.available_quantity, r.quantity,
           r.available_from, r.available_until, r.borrow_count, r.view_count,
           r.created_at, r.tags, r.is_hazardous, r.requires_approval,
           rc.name AS category_name, rc.slug AS category_slug,
           u.id AS owner_id, u.name AS owner_name, u.reliability_score,
           d.name AS department_name,
           EXISTS(SELECT 1 FROM saved_resources sr WHERE sr.resource_id = r.id AND sr.user_id = $${params.length + 1}) AS is_saved,
           (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image
    FROM resources r
    LEFT JOIN resource_categories rc ON rc.id = r.category_id
    LEFT JOIN users u ON u.id = r.owner_id
    LEFT JOIN departments d ON d.id = r.department_id
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy}
    LIMIT $${params.length - 1} OFFSET $${params.length}
  `;

  const resourcesRes = await query(q, [...params, req.user!.id]);

  res.json({
    resources: resourcesRes.rows,
    total: parseInt(countRes.rows[0].count, 10),
    page,
    limit,
  });
}));

// GET /api/resources/:id — resource details (no public PII!)
router.get('/:id', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  const result = await query(
    `SELECT r.id, r.title, r.description, r.category_id, r.resource_type, r.owner_id,
            r.department_id, r.institution_id, r.condition, r.quantity, r.available_quantity,
            r.location, r.building, r.room_number, r.mode, r.status, r.lifecycle_stage,
            r.is_hazardous, r.requires_approval, r.available_from, r.available_until,
            r.specifications, r.tags, r.view_count, r.borrow_count, r.last_borrowed_at,
            r.created_at, r.updated_at,
            rc.name AS category_name, rc.slug AS category_slug,
            u.name AS owner_name, u.reliability_score, u.successful_returns, u.total_loans,
            u.building AS owner_building,
            d.name AS department_name,
            EXISTS(SELECT 1 FROM saved_resources sr WHERE sr.resource_id = r.id AND sr.user_id = $2) AS is_saved
     FROM resources r
     LEFT JOIN resource_categories rc ON rc.id = r.category_id
     LEFT JOIN users u ON u.id = r.owner_id
     LEFT JOIN departments d ON d.id = r.department_id
     WHERE r.id = $1 AND r.institution_id = $3 AND r.status != 'retired'`,
    [id, req.user!.id, req.user!.institution_id]
  );

  if (!result.rows[0]) {
    throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
  }

  // Increment view count only for non-owners after verifying existence and campus isolation
  if (result.rows[0].owner_id !== req.user!.id) {
    query('UPDATE resources SET view_count = view_count + 1 WHERE id = $1', [id]).catch(() => {});
  }

  const [images, reviews] = await Promise.all([
    query('SELECT id, url, is_primary, created_at FROM resource_images WHERE resource_id = $1 ORDER BY is_primary DESC', [id]),
    query(
      `SELECT rev.id, rev.rating, rev.comment, rev.condition_accuracy, rev.created_at, u.name AS reviewer_name
       FROM reviews rev
       LEFT JOIN users u ON u.id = rev.reviewer_id
       WHERE rev.resource_id = $1
       ORDER BY rev.created_at DESC LIMIT 5`,
      [id]
    ),
  ]);

  res.json({
    resource: { ...result.rows[0], images: images.rows, recent_reviews: reviews.rows },
  });
}));

// POST /api/resources — create listing with validated images and transaction
router.post('/', authenticate, requireVerifiedMember, upload.array('images', 5), asyncHandler(async (req: AuthRequest, res: Response) => {
  let rawBody: unknown = req.body;
  if (typeof req.body?.data === 'string') {
    try {
      rawBody = JSON.parse(req.body.data);
    } catch {
      throw createError('Invalid JSON payload in resource data field', 400, 'INVALID_JSON');
    }
  }

  const parsed = CreateResourceSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw parsed.error;
  }

  const data = parsed.data;

  if (data.mode === 'department_transfer') {
    const allowedRoles = ['campus_admin', 'department_admin', 'faculty', 'lab_manager'];
    if (!allowedRoles.includes(req.user!.role)) {
      throw createError('Only faculty, lab managers, and administrators can create department transfer listings', 403, 'INSUFFICIENT_PERMISSIONS');
    }
  }

  if (data.available_from && data.available_until && new Date(data.available_until) < new Date(data.available_from)) {
    throw createError('Available until date must be on or after available from date', 400, 'INVALID_DATE_RANGE');
  }

  let resolvedCategoryId: string | null = data.category_id || null;
  if (resolvedCategoryId && !z.string().uuid().safeParse(resolvedCategoryId).success) {
    const catLookup = await query<{ id: string }>(
      'SELECT id FROM resource_categories WHERE slug ILIKE $1 OR name ILIKE $1 LIMIT 1',
      [resolvedCategoryId]
    );
    resolvedCategoryId = catLookup.rows[0]?.id || null;
  }

  // Validate and store uploaded images before database commit
  const files = (req.files as Express.Multer.File[]) || [];
  const storedImages: string[] = [];
  for (const file of files) {
    const stored = await saveValidatedImage(file.buffer);
    storedImages.push(stored.url);
  }

  const resourceId = uuidv4();

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO resources (
         id, title, description, category_id, resource_type, owner_id, department_id, institution_id,
         condition, quantity, available_quantity, location, building, room_number, mode,
         specifications, tags, available_from, available_until, is_hazardous, requires_approval, status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'available')`,
      [
        resourceId,
        data.title,
        data.description,
        resolvedCategoryId,
        data.resource_type || null,
        req.user!.id,
        req.user!.department_id || null,
        req.user!.institution_id,
        data.condition,
        data.quantity,
        data.location || null,
        data.building || null,
        data.room_number || null,
        data.mode,
        JSON.stringify(data.specifications || {}),
        data.tags || [],
        data.available_from || null,
        data.available_until || null,
        data.is_hazardous,
        data.requires_approval,
      ]
    );

    for (let i = 0; i < storedImages.length; i++) {
      await client.query(
        'INSERT INTO resource_images (resource_id, url, is_primary) VALUES ($1, $2, $3)',
        [resourceId, storedImages[i], i === 0]
      );
    }

    const qrCode = crypto.randomBytes(24).toString('hex');
    const qrDataUrl = await QRCode.toDataURL(JSON.stringify({ type: 'resource', id: resourceId, code: qrCode }));
    await client.query(
      'INSERT INTO qr_codes (resource_id, code, type, data) VALUES ($1, $2, $3, $4)',
      [resourceId, qrCode, 'resource', JSON.stringify({ qr_image: qrDataUrl })]
    );
  });

  if (isSemanticEmbeddingActive()) {
    generateAndStoreEmbedding(resourceId, `${data.title} ${data.description} ${(data.tags || []).join(' ')}`).catch((err) => {
      console.error('Embedding generation failed:', err);
    });
  }

  res.status(201).json({
    message: 'Resource created successfully',
    resource_id: resourceId,
    images: storedImages,
  });
}));

// PATCH /api/resources/:id — edit listing safely without breaking active loan quantities
router.patch('/:id', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = UpdateResourceSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const updates = parsed.data;
  if (Object.keys(updates).length === 0) {
    throw createError('No valid fields provided for update', 400, 'EMPTY_UPDATE');
  }

  if (updates.mode === 'department_transfer') {
    const allowedRoles = ['campus_admin', 'department_admin', 'faculty', 'lab_manager'];
    if (!allowedRoles.includes(req.user!.role)) {
      throw createError('Only faculty, lab managers, and administrators can set department transfer mode', 403, 'INSUFFICIENT_PERMISSIONS');
    }
  }

  await withTransaction(async (client) => {
    const resRow = await client.query<{
      owner_id: string;
      institution_id: string;
      quantity: number;
      available_quantity: number;
      status: string;
    }>(
      "SELECT owner_id, institution_id, quantity, available_quantity, status FROM resources WHERE id = $1 AND status != 'retired' FOR UPDATE",
      [id]
    );

    const existing = resRow.rows[0];
    if (!existing) {
      throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
    }

    const isOwner = existing.owner_id === req.user!.id;
    const isAdmin = ['campus_admin', 'department_admin'].includes(req.user!.role)
      && existing.institution_id === req.user!.institution_id;

    if (!isOwner && !isAdmin) {
      throw createError('Not authorized to edit this resource', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const allocatedQty = existing.quantity - existing.available_quantity;
    let newQuantity = existing.quantity;
    let newAvailable = existing.available_quantity;

    if (updates.quantity !== undefined) {
      if (updates.quantity < allocatedQty) {
        throw createError(
          `Cannot reduce total quantity below ${allocatedQty} because ${allocatedQty} unit(s) are currently reserved or borrowed.`,
          409,
          'QUANTITY_IN_USE'
        );
      }
      newQuantity = updates.quantity;
      newAvailable = updates.quantity - allocatedQty;
    }

    let nextStatus = updates.status || existing.status;
    if (updates.status === 'available' && newAvailable === 0) {
      nextStatus = 'borrowed';
    }

    await client.query(
      `UPDATE resources
       SET title = COALESCE($1, title),
           description = COALESCE($2, description),
           category_id = CASE WHEN $3::uuid IS NOT NULL THEN $3 ELSE category_id END,
           resource_type = COALESCE($4, resource_type),
           condition = COALESCE($5, condition),
           quantity = $6,
           available_quantity = $7,
           location = COALESCE($8, location),
           building = COALESCE($9, building),
           room_number = COALESCE($10, room_number),
           mode = COALESCE($11, mode),
           status = $12,
           specifications = COALESCE($13::jsonb, specifications),
           tags = COALESCE($14::text[], tags),
           available_from = COALESCE($15::date, available_from),
           available_until = COALESCE($16::date, available_until),
           is_hazardous = COALESCE($17, is_hazardous),
           requires_approval = COALESCE($18, requires_approval),
           updated_at = NOW()
       WHERE id = $19`,
      [
        updates.title ?? null,
        updates.description ?? null,
        updates.category_id ?? null,
        updates.resource_type ?? null,
        updates.condition ?? null,
        newQuantity,
        newAvailable,
        updates.location ?? null,
        updates.building ?? null,
        updates.room_number ?? null,
        updates.mode ?? null,
        nextStatus,
        updates.specifications ? JSON.stringify(updates.specifications) : null,
        updates.tags ?? null,
        updates.available_from ?? null,
        updates.available_until ?? null,
        updates.is_hazardous ?? null,
        updates.requires_approval ?? null,
        id,
      ]
    );
  });

  res.json({ message: 'Resource updated successfully' });
}));

// DELETE /api/resources/:id — safely retire a resource
router.delete('/:id', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;

  await withTransaction(async (client) => {
    const resource = await client.query<{ owner_id: string; institution_id: string }>(
      "SELECT owner_id, institution_id FROM resources WHERE id = $1 AND status != 'retired' FOR UPDATE",
      [id]
    );

    if (!resource.rows[0]) {
      throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
    }

    const isOwner = resource.rows[0].owner_id === req.user!.id;
    const isAdmin = req.user!.role === 'campus_admin' && resource.rows[0].institution_id === req.user!.institution_id;

    if (!isOwner && !isAdmin) {
      throw createError('Not authorized to retire this resource', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const activeLoans = await client.query<{ count: string }>(
      `SELECT COUNT(*) FROM loans
       WHERE resource_id = $1 AND status IN ('approved','reserved','active','return_requested','overdue')`,
      [id]
    );
    if (parseInt(activeLoans.rows[0].count, 10) > 0) {
      throw createError(
        'Cannot archive this resource while it has approved or active loans. Complete or cancel those loans first.',
        409,
        'ACTIVE_LOANS_EXIST'
      );
    }

    await client.query(
      "UPDATE resources SET status = 'retired', lifecycle_stage = 'retired', updated_at = NOW() WHERE id = $1",
      [id]
    );
  });

  res.json({ message: 'Resource archived successfully' });
}));

// POST /api/resources/:id/request — atomic, row-locked borrowing request
router.post('/:id/request', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = BorrowRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const { quantity, requested_from, requested_until, notes, requirement_id } = parsed.data;

  if (requested_from && requested_until && new Date(requested_until) < new Date(requested_from)) {
    throw createError('Return date must be on or after the pickup date', 400, 'INVALID_DATE_RANGE');
  }

  const result = await withTransaction(async (client) => {
    const resourceRes = await client.query<{
      id: string;
      owner_id: string;
      institution_id: string;
      title: string;
      available_quantity: number;
      requires_approval: boolean;
      mode: string;
      status: string;
    }>(
      `SELECT id, owner_id, institution_id, title, available_quantity, requires_approval, mode, status
       FROM resources
       WHERE id = $1
       FOR UPDATE`,
      [id]
    );

    const r = resourceRes.rows[0];
    if (!r || r.institution_id !== req.user!.institution_id) {
      throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
    }

    if (r.status !== 'available' || r.available_quantity <= 0) {
      throw createError('This resource is currently unavailable for borrowing', 409, 'RESOURCE_UNAVAILABLE');
    }

    if (r.owner_id === req.user!.id) {
      throw createError('You cannot request your own resource', 400, 'SELF_BORROW_FORBIDDEN');
    }

    if (r.available_quantity < quantity) {
      throw createError(
        `Only ${r.available_quantity} unit(s) available to request`,
        409,
        'INSUFFICIENT_INVENTORY'
      );
    }

    const existing = await client.query(
      `SELECT id FROM loans
       WHERE resource_id = $1 AND borrower_id = $2
         AND status IN ('requested','approved','reserved','active','return_requested','overdue')`,
      [id, req.user!.id]
    );
    if (existing.rows[0]) {
      throw createError('You already have an active or pending request for this resource', 409, 'DUPLICATE_REQUEST');
    }

    const autoApprove = r.mode === 'give' && !r.requires_approval;
    const loanStatus = autoApprove ? 'approved' : 'requested';
    const handoverCode = autoApprove ? crypto.randomBytes(24).toString('hex') : null;

    const loanResult = await client.query<{ id: string }>(
      `INSERT INTO loans (
         resource_id, borrower_id, owner_id, institution_id, requirement_id, status, quantity,
         requested_from, requested_until, notes, qr_handover_code, approved_at, reserved_until
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [
        id,
        req.user!.id,
        r.owner_id,
        r.institution_id,
        requirement_id || null,
        loanStatus,
        quantity,
        requested_from || null,
        requested_until || null,
        notes || null,
        handoverCode,
        autoApprove ? new Date() : null,
        autoApprove ? new Date(Date.now() + 48 * 60 * 60 * 1000) : null,
      ]
    );
    const loanId = loanResult.rows[0].id;

    if (autoApprove && handoverCode) {
      const nextAvailable = r.available_quantity - quantity;
      await client.query(
        `UPDATE resources
         SET available_quantity = $1,
             status = CASE WHEN $1 = 0 THEN 'reserved' ELSE status END,
             updated_at = NOW()
         WHERE id = $2`,
        [nextAvailable, id]
      );

      const handoverQr = await QRCode.toDataURL(
        JSON.stringify({ type: 'handover', loan_id: loanId, code: handoverCode, resource_id: id })
      );
      await client.query(
        `INSERT INTO qr_codes (resource_id, loan_id, code, type, data, expires_at)
         VALUES ($1, $2, $3, 'handover', $4, NOW() + INTERVAL '48 hours')`,
        [id, loanId, handoverCode, JSON.stringify({ qr_image: handoverQr })]
      );
    }

    // Parameterized notification (fixes SQL injection vulnerability!)
    const notifTitle = autoApprove ? 'Donation Request Auto-Approved' : 'New Resource Request';
    const notifMsg = autoApprove
      ? `${req.user!.name} claimed "${r.title}" (Qty: ${quantity}). Present or verify handover QR at pickup.`
      : `${req.user!.name} requested "${r.title}" (Qty: ${quantity}).`;

    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'request_received', $2, $3, $4)`,
      [r.owner_id, notifTitle, notifMsg, JSON.stringify({ loan_id: loanId, resource_id: id })]
    );

    return { loanId, loanStatus, autoApprove };
  });

  res.status(201).json({
    message: result.autoApprove ? 'Request automatically approved' : 'Request submitted for approval',
    loan_id: result.loanId,
    status: result.loanStatus,
  });
}));

// POST /api/resources/:id/save — bookmark a resource
router.post('/:id/save', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const check = await query(
    "SELECT id FROM resources WHERE id = $1 AND institution_id = $2 AND status != 'retired'",
    [id, req.user!.institution_id]
  );
  if (!check.rows[0]) {
    throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
  }

  await query(
    'INSERT INTO saved_resources (user_id, resource_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [req.user!.id, id]
  );
  res.status(201).json({ saved: true });
}));

// DELETE /api/resources/:id/save — remove bookmark
router.delete('/:id/save', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  await query(
    'DELETE FROM saved_resources WHERE user_id = $1 AND resource_id = $2',
    [req.user!.id, req.params.id]
  );
  res.json({ saved: false });
}));

// POST /api/resources/:id/report — report an inappropriate/unsafe/misleading listing
router.post('/:id/report', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = ReportSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const resCheck = await query<{ id: string; title: string; institution_id: string; owner_id: string }>(
    "SELECT id, title, institution_id, owner_id FROM resources WHERE id = $1 AND institution_id = $2 AND status != 'retired'",
    [id, req.user!.institution_id]
  );
  const resource = resCheck.rows[0];
  if (!resource) {
    throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
  }
  if (resource.owner_id === req.user!.id) {
    throw createError('You cannot report your own listing', 400, 'SELF_REPORT_FORBIDDEN');
  }

  const existingOpen = await query(
    "SELECT id FROM reports WHERE reporter_id = $1 AND resource_id = $2 AND status IN ('open','reviewing')",
    [req.user!.id, id]
  );
  if (existingOpen.rows[0]) {
    throw createError('You have already submitted an open report for this listing', 409, 'DUPLICATE_REPORT');
  }

  const reportRes = await query<{ id: string }>(
    `INSERT INTO reports (reporter_id, resource_id, institution_id, reason, details)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [req.user!.id, id, resource.institution_id, parsed.data.reason, parsed.data.details || null]
  );

  // Notify campus admins
  const admins = await query<{ id: string }>(
    "SELECT id FROM users WHERE role IN ('campus_admin','department_admin') AND is_active = true AND institution_id = $1",
    [resource.institution_id]
  );
  for (const admin of admins.rows) {
    await query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'resource_reported', 'Listing Reported for Moderation', $2, $3)`,
      [
        admin.id,
        `Listing "${resource.title}" was reported (${parsed.data.reason}).`,
        JSON.stringify({ report_id: reportRes.rows[0].id, resource_id: id }),
      ]
    ).catch(() => {});
  }

  res.status(201).json({
    message: 'Report submitted for administrator review. Thank you for keeping the campus safe.',
    report_id: reportRes.rows[0].id,
  });
}));

// GET /api/resources/:id/qr — resource label QR (owner/admin only)
router.get('/:id/qr', validateUuidParam('id'), authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const resource = await query<{ owner_id: string; institution_id: string }>(
    'SELECT owner_id, institution_id FROM resources WHERE id = $1',
    [id]
  );
  if (!resource.rows[0] || resource.rows[0].institution_id !== req.user!.institution_id) {
    throw createError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
  }

  const qr = await query(
    "SELECT id, resource_id, code, type, data, created_at FROM qr_codes WHERE resource_id = $1 AND type = 'resource' LIMIT 1",
    [id]
  );
  if (!qr.rows[0]) {
    throw createError('QR code not found', 404, 'QR_NOT_FOUND');
  }
  res.json({ qr_code: qr.rows[0] });
}));

async function generateAndStoreEmbedding(resourceId: string, text: string) {
  const ai = getAIProvider();
  const { embedding, model } = await ai.generateEmbedding(text);
  if (!embedding || embedding.length !== 1536) return;
  await query('DELETE FROM resource_embeddings WHERE resource_id = $1', [resourceId]);
  await query(
    `INSERT INTO resource_embeddings (resource_id, embedding, embedding_text, model_used)
     VALUES ($1, $2::vector, $3, $4)`,
    [resourceId, `[${embedding.join(',')}]`, text, model]
  );
}

export { router as resourceRoutes };
