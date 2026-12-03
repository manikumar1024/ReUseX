import { Router, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/database';
import { authenticate, AuthRequest, requireVerifiedMember } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { getAIProvider } from '../ai';

const router = Router();

const ExtractSchema = z.object({
  query: z.string().trim().min(5, 'Please provide a more detailed description').max(1000),
});

const ClassifySchema = z.object({
  text: z.string().trim().min(3, 'Provide a title or description to classify').max(2000),
});

// POST /api/ai/extract-requirement
router.post('/extract-requirement', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = ExtractSchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Invalid input', 400, 'VALIDATION_ERROR');
  }

  const rawQuery = parsed.data.query;
  const ai = getAIProvider();
  const start = Date.now();
  const result = await ai.extractRequirement(rawQuery);
  const duration = Date.now() - start;

  await query(
    `INSERT INTO ai_interactions (user_id, type, input_summary, output_summary, model_used, duration_ms)
     VALUES ($1, 'requirement_extraction', $2, $3, $4, $5)`,
    [req.user!.id, rawQuery.substring(0, 200), `category:${result.category} type:${result.resource_type}`, ai.name, duration]
  ).catch(() => {});

  res.json({
    extraction: result,
    model: ai.name,
    ai_active: ai.name !== 'disabled',
  });
}));

// POST /api/ai/classify-resource
router.post('/classify-resource', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = ClassifySchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Provide a text description to classify', 400, 'VALIDATION_ERROR');
  }

  const { text } = parsed.data;
  const ai = getAIProvider();
  const result = await ai.classifyResource(text);

  await query(
    `INSERT INTO ai_interactions (user_id, type, input_summary, model_used, confidence, duration_ms)
     VALUES ($1, 'resource_classification', $2, $3, $4, 0)`,
    [req.user!.id, text.substring(0, 200), ai.name, result.confidence]
  ).catch(() => {});

  res.json({
    classification: result,
    model: ai.name,
    ai_active: ai.name !== 'disabled',
    responsible_ai_note:
      result.confidence < 0.7 || ai.name === 'disabled'
        ? 'Please review and verify all suggested fields before publishing your listing.'
        : null,
  });
}));

export { router as aiRoutes };
