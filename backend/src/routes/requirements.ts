import { Router, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/database';
import { authenticate, AuthRequest, requireVerifiedMember } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { validateUuidParam } from '../middleware/validate';
import { getAIProvider } from '../ai';
import { findMatches } from '../services/matchingEngine';

const router = Router();

const CreateRequirementSchema = z.object({
  raw_query: z.string().trim().min(5, 'Please provide a more detailed description of what you need').max(1500),
  duration_days: z.coerce.number().int().min(1).max(365).optional().nullable(),
  required_from: z.string().optional().nullable(),
  required_until: z.string().optional().nullable(),
  budget_max: z.coerce.number().min(0).optional().nullable(),
  preferred_location: z.string().trim().max(200).optional().nullable(),
  urgency: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
});

// POST /api/requirements — create requirement and find campus-scoped matches
router.post('/', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = CreateRequirementSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid requirement input', 400, 'VALIDATION_ERROR');
  }

  const { raw_query, duration_days, required_from, required_until, budget_max, preferred_location, urgency } = parsed.data;
  const ai = getAIProvider();

  const structured = await ai.extractRequirement(raw_query);
  if (duration_days) structured.duration_days = duration_days;
  if (urgency) structured.urgency = urgency;
  if (budget_max) structured.budget_preference = 'specified';
  if (preferred_location) structured.preferred_location = preferred_location;

  const reqResult = await query(
    `INSERT INTO requirements (user_id, raw_query, structured_data, category, resource_type,
      purpose, duration_days, urgency, budget_max, preferred_location, required_from, required_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      req.user!.id,
      raw_query,
      JSON.stringify(structured),
      structured.category,
      structured.resource_type,
      structured.purpose,
      structured.duration_days || duration_days || null,
      structured.urgency,
      budget_max || null,
      preferred_location || structured.preferred_location || null,
      required_from || null,
      required_until || null,
    ]
  );

  const requirement = reqResult.rows[0];
  const matches = await findMatches(structured, req.user!.id, 10, req.user!.institution_id);

  if (matches.length > 0) {
    for (const match of matches.slice(0, 5)) {
      await query(
        `INSERT INTO matches (requirement_id, resource_id, score, score_breakdown, explanation, explanation_points, limitations, ai_model)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT DO NOTHING`,
        [
          requirement.id,
          match.id,
          match.score,
          JSON.stringify(match.score_breakdown),
          match.explanation,
          match.explanation_points,
          match.limitations,
          ai.name,
        ]
      ).catch(() => {});
    }

    await query(
      `INSERT INTO notifications (user_id, type, title, message, data)
       VALUES ($1, 'new_match', 'New Matches Found', $2, $3)`,
      [
        req.user!.id,
        `Found ${matches.length} campus resources matching your request for "${structured.resource_type}"`,
        JSON.stringify({ requirement_id: requirement.id, match_count: matches.length }),
      ]
    ).catch(() => {});
  }

  res.status(201).json({
    requirement,
    structured_understanding: structured,
    matches,
    ai_active: ai.name !== 'disabled',
    message:
      matches.length > 0
        ? `Found ${matches.length} matching resources on campus`
        : "No exact matches found right now. Your requirement is saved — you'll be notified when matching resources become available.",
  });
}));

// GET /api/requirements
router.get('/', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const result = await query(
    `SELECT r.*,
            (SELECT COUNT(*)::int FROM matches m WHERE m.requirement_id = r.id) AS match_count
     FROM requirements r
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC`,
    [req.user!.id]
  );
  res.json({ requirements: result.rows });
}));

// GET /api/requirements/:id/matches
router.get('/:id/matches', authenticate, requireVerifiedMember, validateUuidParam('id'), asyncHandler(async (req: AuthRequest, res: Response) => {
  const { id } = req.params;
  const { refresh = 'false' } = req.query as { refresh?: string };

  const reqResult = await query('SELECT * FROM requirements WHERE id = $1 AND user_id = $2', [id, req.user!.id]);
  if (!reqResult.rows[0]) {
    throw createError('Requirement not found', 404, 'NOT_FOUND');
  }

  const requirement = reqResult.rows[0];

  if (refresh === 'true') {
    const ai = getAIProvider();
    const structured = await ai.extractRequirement(requirement.raw_query);
    const matches = await findMatches(structured, req.user!.id, 10, req.user!.institution_id);
    res.json({ requirement, matches, refreshed: true });
    return;
  }

  const matchResult = await query(
    `SELECT m.*, r.title, r.description, r.condition, r.status, r.location, r.building,
            r.mode, r.available_quantity, r.available_from, r.available_until,
            u.name AS owner_name, u.reliability_score,
            d.name AS department_name,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image
     FROM matches m
     JOIN resources r ON r.id = m.resource_id
     LEFT JOIN users u ON u.id = r.owner_id
     LEFT JOIN departments d ON d.id = r.department_id
     WHERE m.requirement_id = $1
       AND r.status = 'available'
       AND r.available_quantity > 0
       AND r.institution_id = $2
     ORDER BY m.score DESC`,
    [id, req.user!.institution_id]
  );

  res.json({ requirement, matches: matchResult.rows });
}));

export { router as requirementRoutes };
