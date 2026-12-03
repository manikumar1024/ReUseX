import { Router, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/database';
import { AuthRequest, optionalAuth } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { parsePagination } from '../middleware/validate';
import { semanticSearch } from '../services/matchingEngine';

const router = Router();

const SemanticSearchBodySchema = z.object({
  q: z.string().trim().min(2, 'Search query must be at least 2 characters').max(300),
  category: z.string().trim().max(100).optional(),
  mode: z.enum(['borrow', 'give', 'exchange', 'department_transfer']).optional(),
  condition: z.enum(['excellent', 'good', 'fair', 'poor']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// POST /api/search/semantic
router.post('/semantic', optionalAuth, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = SemanticSearchBodySchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid search query', 400, 'VALIDATION_ERROR');
  }

  const { q, category, mode, condition, limit } = parsed.data;
  const results = await semanticSearch(
    q,
    {
      category,
      mode,
      condition,
      institution_id: req.user?.institution_id || null,
    },
    req.user?.id,
    limit
  );

  res.json({ results, query: q, count: results.length });
}));

// GET /api/search — keyword + FTS + structured filters + sorting + pagination
router.get('/', optionalAuth, asyncHandler(async (req: AuthRequest, res: Response) => {
  const {
    q = '',
    category,
    mode,
    condition,
    sort = 'newest',
  } = req.query as Record<string, string | undefined>;
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 50);

  const trimmed = (q || '').trim();

  if (!trimmed) {
    const params: unknown[] = [];
    const where: string[] = ["r.status = 'available'", 'r.available_quantity > 0'];

    if (req.user?.institution_id) {
      params.push(req.user.institution_id);
      where.push(`r.institution_id = $${params.length}`);
    }
    if (category) {
      params.push(category);
      where.push(`rc.slug = $${params.length}`);
    }
    if (mode) {
      params.push(mode);
      where.push(`r.mode = $${params.length}`);
    }
    if (condition) {
      params.push(condition);
      where.push(`r.condition = $${params.length}`);
    }

    let orderBy = 'r.created_at DESC';
    if (sort === 'most_borrowed') orderBy = 'r.borrow_count DESC, r.created_at DESC';
    else if (sort === 'title_asc') orderBy = 'r.title ASC';
    else if (sort === 'quantity_desc') orderBy = 'r.available_quantity DESC, r.created_at DESC';

    const countResult = await query<{ count: string }>(
      `SELECT COUNT(*) AS count
       FROM resources r
       LEFT JOIN resource_categories rc ON rc.id = r.category_id
       WHERE ${where.join(' AND ')}`,
      params
    );
    const total = parseInt(countResult.rows[0]?.count || '0', 10);

    params.push(limit, offset);

    const result = await query(
      `SELECT r.id, r.title, r.description, r.resource_type, r.condition, r.status,
              r.location, r.building, r.mode, r.available_quantity, r.quantity, r.borrow_count, r.created_at,
              rc.slug AS category_slug, rc.name AS category_name,
              u.name AS owner_name, u.reliability_score,
              d.name AS department_name,
              (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image
       FROM resources r
       LEFT JOIN resource_categories rc ON rc.id = r.category_id
       LEFT JOIN users u ON u.id = r.owner_id
       LEFT JOIN departments d ON d.id = r.department_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderBy}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      results: result.rows,
      query: '',
      count: result.rows.length,
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    });
    return;
  }

  const results = await semanticSearch(
    trimmed,
    {
      category,
      mode,
      condition,
      institution_id: req.user?.institution_id || null,
    },
    req.user?.id,
    Math.min(limit, 50)
  );

  res.json({
    results,
    query: trimmed,
    count: results.length,
    total: results.length,
    page: 1,
    limit,
    total_pages: 1,
  });
}));

export { router as searchRoutes };
