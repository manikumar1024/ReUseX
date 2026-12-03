import { Router, Response } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/database';
import { authenticate, AuthRequest, requireVerifiedMember } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { validateUuidParam } from '../middleware/validate';

const router = Router();

const CreateReviewSchema = z.object({
  loan_id: z.string().uuid('Invalid loan ID'),
  rating: z.coerce.number().int().min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
  comment: z.string().trim().max(1000).optional().nullable(),
  condition_accuracy: z.coerce.number().int().min(1).max(5).optional().nullable(),
});

// POST /api/users/reviews
router.post('/reviews', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = CreateReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid review input', 400, 'VALIDATION_ERROR');
  }

  const { loan_id, rating, comment, condition_accuracy } = parsed.data;

  await withTransaction(async (client) => {
    const loanRes = await client.query<{
      id: string;
      borrower_id: string;
      owner_id: string;
      resource_id: string;
    }>(
      `SELECT id, borrower_id, owner_id, resource_id
       FROM loans
       WHERE id = $1 AND (borrower_id = $2 OR owner_id = $2) AND status = 'returned'
       LIMIT 1`,
      [loan_id, req.user!.id]
    );

    const loan = loanRes.rows[0];
    if (!loan) {
      throw createError('Completed loan not found', 404, 'LOAN_NOT_FOUND');
    }

    const revieweeId = req.user!.id === loan.borrower_id ? loan.owner_id : loan.borrower_id;
    const reviewType = req.user!.id === loan.borrower_id ? 'owner_review' : 'borrower_review';

    const existing = await client.query(
      'SELECT id FROM reviews WHERE loan_id = $1 AND reviewer_id = $2',
      [loan_id, req.user!.id]
    );
    if (existing.rows[0]) {
      throw createError('You have already reviewed this loan', 409, 'DUPLICATE_REVIEW');
    }

    await client.query(
      `INSERT INTO reviews (loan_id, reviewer_id, reviewee_id, resource_id, rating, comment, condition_accuracy, type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [loan_id, req.user!.id, revieweeId, loan.resource_id, rating, comment || null, condition_accuracy || null, reviewType]
    );

    const avgRes = await client.query<{ avg: string | null }>(
      'SELECT AVG(rating)::NUMERIC(4,2) AS avg FROM reviews WHERE reviewee_id = $1',
      [revieweeId]
    );
    const newScore = Math.min(5, Math.max(0, parseFloat(avgRes.rows[0]?.avg || '5')));
    await client.query('UPDATE users SET reliability_score = $1 WHERE id = $2', [newScore, revieweeId]);
  });

  res.status(201).json({ message: 'Review submitted successfully' });
}));

// GET /api/users/:id — public campus profile (no private PII)
router.get('/:id', validateUuidParam('id'), asyncHandler(async (req, res: Response) => {
  const result = await query(
    `SELECT u.id, u.name, u.role, u.reliability_score, u.total_loans, u.successful_returns,
            u.created_at, d.name AS department_name, u.building,
            (SELECT COUNT(*)::int FROM resources WHERE owner_id = u.id AND status = 'available') AS active_resources
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.id = $1 AND u.is_active = true`,
    [req.params.id]
  );

  if (!result.rows[0]) {
    throw createError('User not found', 404, 'USER_NOT_FOUND');
  }

  const reviews = await query(
    `SELECT rev.rating, rev.comment, rev.created_at, u.name AS reviewer_name
     FROM reviews rev
     LEFT JOIN users u ON u.id = rev.reviewer_id
     WHERE rev.reviewee_id = $1
     ORDER BY rev.created_at DESC
     LIMIT 10`,
    [req.params.id]
  );

  res.json({
    user: result.rows[0],
    reviews: reviews.rows,
  });
}));

export { router as userRoutes };
