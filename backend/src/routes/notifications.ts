import { Router, Response } from 'express';
import { query } from '../config/database';
import { authenticate, AuthRequest } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { parsePagination, validateUuidParam } from '../middleware/validate';

const router = Router();

// GET /api/notifications
router.get('/', authenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  const { unread_only = 'false' } = req.query as Record<string, string>;
  const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>, 50);

  const params: unknown[] = [req.user!.id];
  const where = ['user_id = $1'];

  if (unread_only === 'true') {
    where.push('is_read = false');
  }

  params.push(limit, offset);

  const result = await query(
    `SELECT id, user_id, type, title, message, data, is_read, created_at
     FROM notifications
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const countRes = await query<{ count: string }>(
    'SELECT COUNT(*) AS count FROM notifications WHERE user_id = $1 AND is_read = false',
    [req.user!.id]
  );

  res.json({
    notifications: result.rows,
    unread_count: parseInt(countRes.rows[0]?.count || '0', 10),
    page,
    limit,
  });
}));

// PATCH /api/notifications/read-all — must come before /:id/read
router.patch('/read-all', authenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  await query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND is_read = false', [req.user!.id]);
  res.json({ message: 'All notifications marked as read' });
}));

// PATCH /api/notifications/:id/read
router.patch('/:id/read', authenticate, validateUuidParam('id'), asyncHandler(async (req: AuthRequest, res: Response) => {
  const result = await query(
    'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2 RETURNING id',
    [req.params.id, req.user!.id]
  );
  if (!result.rows[0]) {
    throw createError('Notification not found', 404, 'NOT_FOUND');
  }
  res.json({ message: 'Notification marked as read' });
}));

export { router as notificationRoutes };
