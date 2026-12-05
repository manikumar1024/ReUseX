import { Router, Response } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/database';
import { authenticate, authorize, AuthRequest } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { parsePagination, validateUuidParam } from '../middleware/validate';
import { getAIProvider, isSemanticEmbeddingActive } from '../ai';
import { revokeAllUserSessions } from '../services/sessionService';

const router = Router();
const staffRoles = ['campus_admin', 'department_admin', 'faculty', 'lab_manager'] as const;
const adminRoles = ['campus_admin', 'department_admin'] as const;

const UpdateUserSchema = z.object({
  is_active: z.boolean().optional(),
  role: z.enum(['student', 'faculty', 'department_admin', 'lab_manager', 'club_org', 'campus_admin']).optional(),
  suspended_reason: z.string().trim().max(500).optional().nullable(),
});

const ReviewMembershipSchema = z.object({
  status: z.enum(['approved', 'rejected', 'suspended']),
  role: z.enum(['student', 'faculty', 'department_admin', 'lab_manager', 'club_org']).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

const ReviewReportSchema = z.object({
  status: z.enum(['reviewing', 'resolved', 'dismissed']),
  resolution_notes: z.string().trim().max(1000).optional().nullable(),
  resource_action: z.enum(['none', 'mark_unavailable', 'retire']).default('none'),
});

const CategorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().min(2).max(100).regex(/^[a-z0-9-]+$/),
  requires_approval: z.boolean().default(false),
  is_hazardous: z.boolean().default(false),
  description: z.string().trim().max(500).optional().nullable(),
});

const DepartmentSchema = z.object({
  name: z.string().trim().min(2).max(200),
  code: z.string().trim().min(2).max(50),
  building: z.string().trim().max(100).optional().nullable(),
  description: z.string().trim().max(500).optional().nullable(),
});

const KnowledgeSchema = z.object({
  title: z.string().trim().min(3).max(300),
  content: z.string().trim().min(20).max(20000),
  type: z.enum(['policy', 'manual', 'safety', 'faq', 'guide']).default('policy'),
  tags: z.array(z.string().trim().max(50)).max(20).default([]),
});

function scopeWhere(req: AuthRequest, alias = ''): { clause: string; params: unknown[] } {
  const prefix = alias ? `${alias}.` : '';
  if (req.user?.institution_id) {
    return { clause: `${prefix}institution_id = $1`, params: [req.user.institution_id] };
  }
  return { clause: '1=1', params: [] };
}

// GET /api/admin/analytics
router.get('/analytics', authenticate, authorize(...staffRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const rScope = scopeWhere(req, 'r');
  const lScope = scopeWhere(req, 'l');

  const [resourceStats, loanStats, impactStats, categoryStats, recentActivity, trendRes, deptRes] = await Promise.all([
    query(
      `SELECT
         COUNT(*) AS total,
         COUNT(*) FILTER (WHERE r.status = 'available') AS available,
         COUNT(*) FILTER (WHERE r.status = 'borrowed') AS borrowed,
         COUNT(*) FILTER (WHERE r.lifecycle_stage = 'underutilized') AS underutilized,
         COUNT(*) FILTER (WHERE r.created_at > NOW() - INTERVAL '30 days') AS added_last_30d
       FROM resources r
       WHERE r.status != 'retired' AND ${rScope.clause}`,
      rScope.params
    ),
    query(
      `SELECT
         COUNT(*) AS total_loans,
         COUNT(*) FILTER (WHERE l.status = 'returned') AS completed,
         COUNT(*) FILTER (WHERE l.status = 'active') AS active,
         COUNT(*) FILTER (WHERE l.status = 'overdue') AS overdue,
         COUNT(*) FILTER (WHERE l.created_at > NOW() - INTERVAL '30 days') AS new_last_30d
       FROM loans l
       WHERE ${lScope.clause}`,
      lScope.params
    ),
    query(
      `SELECT
         COALESCE(SUM(ir.estimated_value), 0) AS total_value_saved,
         COALESCE(SUM(ir.estimated_co2_kg), 0) AS total_co2_saved,
         COUNT(*) AS total_reuse_events,
         COUNT(*) FILTER (WHERE ir.created_at > NOW() - INTERVAL '30 days') AS events_last_30d
       FROM impact_records ir
       JOIN loans l ON l.id = ir.loan_id
       WHERE ${lScope.clause}`,
      lScope.params
    ),
    query(
      `SELECT rc.name AS category, rc.slug, COUNT(r.id)::int AS count
       FROM resource_categories rc
       LEFT JOIN resources r ON r.category_id = rc.id AND r.status != 'retired' ${req.user?.institution_id ? 'AND r.institution_id = $1' : ''}
       GROUP BY rc.id, rc.name, rc.slug
       ORDER BY count DESC
       LIMIT 10`,
      rScope.params
    ),
    query(
      `SELECT r.id, r.title, r.status, r.created_at, u.name AS owner_name
       FROM resources r
       JOIN users u ON u.id = r.owner_id
       WHERE r.created_at > NOW() - INTERVAL '14 days' AND ${rScope.clause}
       ORDER BY r.created_at DESC
       LIMIT 10`,
      rScope.params
    ),
    query(
      `SELECT DATE_TRUNC('month', l.created_at) AS month, COUNT(*)::int AS count
       FROM loans l
       WHERE l.status = 'returned' AND l.created_at > NOW() - INTERVAL '6 months' AND ${lScope.clause}
       GROUP BY month
       ORDER BY month ASC`,
      lScope.params
    ),
    query(
      `SELECT d.name AS department, COUNT(r.id)::int AS resource_count
       FROM departments d
       LEFT JOIN resources r ON r.department_id = d.id AND r.status != 'retired'
       WHERE ${req.user?.institution_id ? 'd.institution_id = $1' : '1=1'}
       GROUP BY d.id, d.name
       ORDER BY resource_count DESC`,
      rScope.params
    ),
  ]);

  res.json({
    resources: resourceStats.rows[0],
    loans: loanStats.rows[0],
    impact: impactStats.rows[0],
    categories: categoryStats.rows,
    recent_activity: recentActivity.rows,
    monthly_trend: trendRes.rows,
    departments: deptRes.rows,
  });
}));

// GET /api/admin/circularity-score
router.get('/circularity-score', authenticate, authorize(...staffRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const scope = scopeWhere(req);
  const [resourceRes, loanRes, impactRes] = await Promise.all([
    query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE borrow_count > 0)::int AS reused FROM resources WHERE status != 'retired' AND ${scope.clause}`, scope.params),
    query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'returned')::int AS completed FROM loans WHERE ${scope.clause}`, scope.params),
    query(`SELECT COALESCE(SUM(ir.estimated_value), 0) AS saved, COUNT(*)::int AS events FROM impact_records ir JOIN loans l ON l.id = ir.loan_id WHERE ${req.user?.institution_id ? 'l.institution_id = $1' : '1=1'}`, scope.params),
  ]);

  const r = resourceRes.rows[0];
  const l = loanRes.rows[0];
  const i = impactRes.rows[0];

  const reuseRate = r.total > 0 ? (r.reused / r.total) * 100 : 0;
  const returnRate = l.total > 0 ? (l.completed / Math.max(l.total, 1)) * 100 : 100;
  const impactScore = Math.min(100, i.events * 2);
  const score = Math.round(reuseRate * 0.4 + returnRate * 0.35 + impactScore * 0.25);

  res.json({
    score: Math.max(0, Math.min(100, score)),
    components: {
      reuse_rate: Math.round(reuseRate),
      return_rate: Math.round(returnRate),
      impact_score: Math.round(impactScore),
    },
    raw: { resources: r, loans: l, impact: i },
    description:
      score >= 80
        ? 'Excellent campus circularity'
        : score >= 60
        ? 'Good progress — keep sharing resources'
        : score >= 40
        ? 'Moderate — encourage more listings'
        : 'Early stage — grow the community',
  });
}));

// GET /api/admin/underutilized
router.get('/underutilized', authenticate, authorize(...staffRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const scope = scopeWhere(req, 'r');
  const result = await query(
    `SELECT r.id, r.title, r.description, r.condition, r.borrow_count, r.last_borrowed_at,
            r.created_at, r.location, r.building,
            EXTRACT(DAY FROM NOW() - COALESCE(r.last_borrowed_at, r.created_at))::int AS idle_days,
            u.name AS owner_name, d.name AS department_name, rc.name AS category_name
     FROM resources r
     LEFT JOIN users u ON u.id = r.owner_id
     LEFT JOIN departments d ON d.id = r.department_id
     LEFT JOIN resource_categories rc ON rc.id = r.category_id
     WHERE r.status = 'available'
       AND r.borrow_count < 3
       AND r.created_at < NOW() - INTERVAL '30 days'
       AND ${scope.clause}
     ORDER BY idle_days DESC
     LIMIT 20`,
    scope.params
  );

  res.json({ resources: result.rows });
}));

// GET /api/admin/users
router.get('/users', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const { role, search } = req.query as Record<string, string | undefined>;
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 50);
  const params: unknown[] = [];
  const where: string[] = [];

  if (req.user?.institution_id) {
    params.push(req.user.institution_id);
    where.push(`u.institution_id = $${params.length}`);
  }
  if (role) {
    params.push(role);
    where.push(`u.role = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }

  params.push(limit, offset);

  const result = await query(
    `SELECT u.id, u.email, u.name, u.role, u.is_active, u.is_verified, u.reliability_score,
            u.total_loans, u.successful_returns, u.created_at, u.last_login_at,
            d.name AS department_name,
            im.status AS membership_status,
            (SELECT COUNT(*)::int FROM resources WHERE owner_id = u.id AND status != 'retired') AS resource_count
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN institution_memberships im ON im.user_id = u.id AND im.institution_id = u.institution_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY u.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  res.json({ users: result.rows, page, limit });
}));

// PATCH /api/admin/users/:id
router.patch('/users/:id', authenticate, authorize('campus_admin'), validateUuidParam('id'), asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const parsed = UpdateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid user update payload', 400, 'VALIDATION_ERROR');
  }

  const { is_active, role, suspended_reason } = parsed.data;
  if (id === req.user!.id && is_active === false) {
    throw createError('You cannot suspend your own administrator account', 400, 'SELF_SUSPEND_FORBIDDEN');
  }

  const result = await query(
    `UPDATE users
     SET is_active = COALESCE($1, is_active),
         role = COALESCE($2, role),
         suspended_reason = CASE WHEN $1 = false THEN COALESCE($3, suspended_reason) WHEN $1 = true THEN NULL ELSE suspended_reason END,
         suspended_at = CASE WHEN $1 = false THEN NOW() WHEN $1 = true THEN NULL ELSE suspended_at END,
         updated_at = NOW()
     WHERE id = $4
       ${req.user?.institution_id ? 'AND institution_id = $5' : ''}
     RETURNING id`,
    req.user?.institution_id ? [is_active ?? null, role ?? null, suspended_reason ?? null, id, req.user.institution_id] : [is_active ?? null, role ?? null, suspended_reason ?? null, id]
  );

  if (!result.rows[0]) {
    throw createError('User not found in your institution', 404, 'USER_NOT_FOUND');
  }

  if (is_active === false) {
    await revokeAllUserSessions(id);
  }

  await query(
    `INSERT INTO audit_logs (user_id, institution_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'user_updated', 'users', $3, $4)`,
    [req.user!.id, req.user!.institution_id, id, JSON.stringify({ is_active, role, suspended_reason })]
  );

  res.json({ message: 'User updated successfully' });
}));

// GET /api/admin/memberships — institutional membership approval queue
router.get('/memberships', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status = 'pending' } = req.query as { status?: string };
  const params: unknown[] = [];
  const where: string[] = [];

  if (req.user?.institution_id) {
    params.push(req.user.institution_id);
    where.push(`im.institution_id = $${params.length}`);
  }
  if (status && status !== 'all') {
    params.push(status);
    where.push(`im.status = $${params.length}`);
  }

  const result = await query(
    `SELECT im.*, u.name AS user_name, u.email AS google_email, u.avatar_url,
            d.name AS department_name, i.name AS institution_name
     FROM institution_memberships im
     JOIN users u ON u.id = im.user_id
     JOIN institutions i ON i.id = im.institution_id
     LEFT JOIN departments d ON d.id = im.department_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY im.created_at DESC
     LIMIT 100`,
    params
  );

  res.json({ memberships: result.rows });
}));

// PATCH /api/admin/memberships/:id — approve/reject/suspend membership
router.patch('/memberships/:id', authenticate, authorize(...adminRoles), validateUuidParam('id'), asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = ReviewMembershipSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid membership action', 400, 'VALIDATION_ERROR');
  }

  const { status, role, notes } = parsed.data;

  await withTransaction(async (client) => {
    const memRes = await client.query<{ id: string; user_id: string; institution_id: string; requested_role: string }>(
      `SELECT id, user_id, institution_id, requested_role
       FROM institution_memberships
       WHERE id = $1 ${req.user?.institution_id ? 'AND institution_id = $2' : ''}
       FOR UPDATE`,
      req.user?.institution_id ? [req.params.id, req.user.institution_id] : [req.params.id]
    );

    const mem = memRes.rows[0];
    if (!mem) {
      throw createError('Membership request not found', 404, 'NOT_FOUND');
    }

    await client.query(
      `UPDATE institution_memberships
       SET status = $1,
           notes = COALESCE($2, notes),
           reviewed_by = $3,
           reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $4`,
      [status, notes ?? null, req.user!.id, mem.id]
    );

    if (status === 'approved') {
      const assignedRole = role || (mem.requested_role === 'faculty' || mem.requested_role === 'lab_manager' || mem.requested_role === 'club_org' ? mem.requested_role : 'student');
      await client.query(
        `UPDATE users
         SET is_verified = true,
             institution_id = $1,
             role = CASE WHEN role = 'campus_admin' THEN role ELSE $2 END,
             updated_at = NOW()
         WHERE id = $3`,
        [mem.institution_id, assignedRole, mem.user_id]
      );
    } else if (status === 'suspended' || status === 'rejected') {
      await client.query(`UPDATE users SET is_verified = false, updated_at = NOW() WHERE id = $1`, [mem.user_id]);
    }

    await client.query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'membership_update', $2, $3, $4)`,
      [
        mem.user_id,
        status === 'approved' ? 'Campus Membership Approved' : 'Campus Membership Update',
        status === 'approved'
          ? 'Your institutional membership has been approved. You now have full access to the campus marketplace.'
          : `Your campus membership status was updated to ${status}.`,
        JSON.stringify({ membership_id: mem.id, status }),
      ]
    );

    await client.query(
      `INSERT INTO audit_logs (user_id, institution_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'membership_reviewed', 'institution_memberships', $3, $4)`,
      [req.user!.id, mem.institution_id, mem.id, JSON.stringify({ status, role })]
    );
  });

  res.json({ message: `Membership ${status}` });
}));

// GET /api/admin/reports — moderation queue
router.get('/reports', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status = 'open' } = req.query as { status?: string };
  const params: unknown[] = [];
  const where: string[] = [];

  if (req.user?.institution_id) {
    params.push(req.user.institution_id);
    where.push(`rep.institution_id = $${params.length}`);
  }
  if (status && status !== 'all') {
    params.push(status);
    where.push(`rep.status = $${params.length}`);
  }

  const result = await query(
    `SELECT rep.*,
            r.title AS resource_title, r.status AS resource_status,
            reporter.name AS reporter_name, reporter.email AS reporter_email,
            owner.name AS owner_name
     FROM reports rep
     JOIN resources r ON r.id = rep.resource_id
     JOIN users reporter ON reporter.id = rep.reporter_id
     JOIN users owner ON owner.id = r.owner_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY rep.created_at DESC
     LIMIT 100`,
    params
  );

  res.json({ reports: result.rows });
}));

// PATCH /api/admin/reports/:id
router.patch('/reports/:id', authenticate, authorize(...adminRoles), validateUuidParam('id'), asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = ReviewReportSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid report resolution payload', 400, 'VALIDATION_ERROR');
  }

  const { status, resolution_notes, resource_action } = parsed.data;

  await withTransaction(async (client) => {
    const repRes = await client.query<{ id: string; resource_id: string; institution_id: string }>(
      `SELECT rep.id, rep.resource_id, rep.institution_id
       FROM reports rep
       JOIN resources r ON r.id = rep.resource_id
       WHERE rep.id = $1
         AND rep.institution_id = $2
         AND r.institution_id = $2
       FOR UPDATE OF rep, r`,
      [req.params.id, req.user!.institution_id]
    );
    const report = repRes.rows[0];
    if (!report) {
      throw createError('Report not found', 404, 'NOT_FOUND');
    }

    await client.query(
      `UPDATE reports
       SET status = $1, resolution_notes = $2, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW()
       WHERE id = $4`,
      [status, resolution_notes ?? null, req.user!.id, report.id]
    );

    if (resource_action === 'mark_unavailable') {
      await client.query(`UPDATE resources SET status = 'unavailable', updated_at = NOW() WHERE id = $1`, [report.resource_id]);
    } else if (resource_action === 'retire') {
      await client.query(`UPDATE resources SET status = 'retired', updated_at = NOW() WHERE id = $1`, [report.resource_id]);
    }

    await client.query(
      `INSERT INTO audit_logs (user_id, institution_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'report_moderated', 'reports', $3, $4)`,
      [req.user!.id, report.institution_id, report.id, JSON.stringify({ status, resource_action })]
    );
  });

  res.json({ message: 'Report updated' });
}));

// GET /api/admin/overdue-loans
router.get('/overdue-loans', authenticate, authorize(...staffRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const scope = scopeWhere(req, 'l');
  const result = await query(
    `SELECT l.id, l.status, l.requested_until, l.quantity, l.created_at,
            r.title AS resource_title,
            b.name AS borrower_name, b.email AS borrower_email,
            o.name AS owner_name
     FROM loans l
     JOIN resources r ON r.id = l.resource_id
     JOIN users b ON b.id = l.borrower_id
     JOIN users o ON o.id = l.owner_id
     WHERE l.status = 'overdue' AND ${scope.clause}
     ORDER BY l.requested_until ASC`,
    scope.params
  );
  res.json({ overdue_loans: result.rows });
}));

// Categories & Departments management
router.post('/categories', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = CategorySchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid category', 400, 'VALIDATION_ERROR');
  }
  const { name, slug, requires_approval, is_hazardous, description } = parsed.data;
  const result = await query(
    `INSERT INTO resource_categories (name, slug, requires_approval, is_hazardous, description)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [name, slug, requires_approval, is_hazardous, description || null]
  );
  res.status(201).json({ category: result.rows[0] });
}));

router.post('/departments', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = DepartmentSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid department', 400, 'VALIDATION_ERROR');
  }
  const { name, code, building, description } = parsed.data;
  const result = await query(
    `INSERT INTO departments (name, code, building, description, institution_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [name, code, building || null, description || null, req.user!.institution_id]
  );
  res.status(201).json({ department: result.rows[0] });
}));

// GET /api/admin/audit-logs
router.get('/audit-logs', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const scope = scopeWhere(req, 'al');
  const result = await query(
    `SELECT al.id, al.action, al.entity_type, al.entity_id, al.details, al.created_at,
            u.name AS actor_name, u.email AS actor_email
     FROM audit_logs al
     LEFT JOIN users u ON u.id = al.user_id
     WHERE ${scope.clause}
     ORDER BY al.created_at DESC
     LIMIT 100`,
    scope.params
  );
  res.json({ logs: result.rows });
}));

// Knowledge Base management
router.get('/knowledge-base', authenticate, authorize(...staffRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const scope = scopeWhere(req);
  const result = await query(
    `SELECT * FROM knowledge_documents WHERE is_active = true AND (${scope.clause} OR institution_id IS NULL) ORDER BY created_at DESC`,
    scope.params
  );
  res.json({ documents: result.rows });
}));

router.post('/knowledge-base', authenticate, authorize(...adminRoles), asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = KnowledgeSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Title and content are required', 400, 'VALIDATION_ERROR');
  }
  const { title, content, type, tags } = parsed.data;

  const docResult = await query<{ id: string }>(
    `INSERT INTO knowledge_documents (title, content, type, tags, created_by, institution_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [title, content, type, tags, req.user!.id, req.user!.institution_id]
  );

  const docId = docResult.rows[0].id;
  const chunks = chunkText(content, 500);
  const ai = getAIProvider();
  const embedActive = isSemanticEmbeddingActive();

  for (let i = 0; i < chunks.length; i++) {
    let inserted = false;
    if (embedActive) {
      const { embedding } = await ai.generateEmbedding(chunks[i]);
      if (embedding.length === 1536) {
        await query(
          'INSERT INTO knowledge_chunks (document_id, chunk_index, content, embedding) VALUES ($1, $2, $3, $4::vector)',
          [docId, i, chunks[i], `[${embedding.join(',')}]`]
        );
        inserted = true;
      }
    }
    if (!inserted) {
      await query(
        'INSERT INTO knowledge_chunks (document_id, chunk_index, content) VALUES ($1, $2, $3)',
        [docId, i, chunks[i]]
      );
    }
  }

  res.status(201).json({ message: 'Document added to knowledge base', document_id: docId });
}));

function chunkText(text: string, maxLength: number): string[] {
  const sentences = text.split(/[.!?]\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if ((current + sentence).length > maxLength && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current += ' ' + sentence;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export { router as adminRoutes };
