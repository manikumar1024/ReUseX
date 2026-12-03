import { Router, Response } from 'express';
import { z } from 'zod';
import { query } from '../config/database';
import { authenticate, AuthRequest, requireVerifiedMember } from '../middleware/auth';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { getAIProvider, isSemanticEmbeddingActive } from '../ai';

const router = Router();

const RagQuerySchema = z.object({
  question: z.string().trim().min(5, 'Please provide a question (at least 5 characters)').max(1000),
});

interface RagChunkRow {
  content: string;
  title: string;
  document_id: string;
  similarity?: number;
}

// POST /api/rag/query
router.post('/query', authenticate, requireVerifiedMember, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = RagQuerySchema.safeParse(req.body);
  if (!parsed.success) {
    throw createError(parsed.error.errors[0]?.message || 'Please provide a valid question', 400, 'VALIDATION_ERROR');
  }

  const { question } = parsed.data;
  const institutionId = req.user!.institution_id;
  const ai = getAIProvider();

  let chunks: RagChunkRow[] = [];

  if (isSemanticEmbeddingActive()) {
    try {
      const { embedding } = await ai.generateEmbedding(question);
      if (embedding.length === 1536) {
        const result = await query<RagChunkRow>(
          `SELECT kc.content, kd.title, kd.id AS document_id,
                  (1 - (kc.embedding <=> $1::vector))::float AS similarity
           FROM knowledge_chunks kc
           JOIN knowledge_documents kd ON kd.id = kc.document_id
           WHERE kd.is_active = true
             AND (kd.institution_id IS NULL OR kd.institution_id = $2)
             AND kc.embedding IS NOT NULL
           ORDER BY kc.embedding <=> $1::vector
           LIMIT 5`,
          [`[${embedding.join(',')}]`, institutionId]
        );
        chunks = result.rows.filter((r) => (r.similarity ?? 0) > 0.3);
      }
    } catch {
      // Fall through to deterministic full-text search
    }
  }

  if (chunks.length === 0) {
    // Deterministic PostgreSQL full-text search + keyword token fallback
    const ftsRes = await query<RagChunkRow>(
      `SELECT kc.content, kd.title, kd.id AS document_id,
              ts_rank(to_tsvector('english', kd.title || ' ' || kc.content), plainto_tsquery('english', $1))::float AS similarity
       FROM knowledge_chunks kc
       JOIN knowledge_documents kd ON kd.id = kc.document_id
       WHERE kd.is_active = true
         AND (kd.institution_id IS NULL OR kd.institution_id = $2)
         AND (
           to_tsvector('english', kd.title || ' ' || kc.content) @@ plainto_tsquery('english', $1)
           OR kc.content ILIKE $3
           OR kd.title ILIKE $3
         )
       ORDER BY similarity DESC
       LIMIT 5`,
      [question, institutionId, `%${question.split(/\s+/).filter((w) => w.length > 2).slice(0, 2).join('%') || question}%`]
    );
    chunks = ftsRes.rows;
  }

  const contextTexts = chunks.map((c) => c.content);
  const sources = chunks.map((c) => ({ title: c.title, id: c.document_id }));

  const response = await ai.answerWithRAG(question, contextTexts, sources);

  await query(
    `INSERT INTO ai_interactions (user_id, type, input_summary, model_used, confidence)
     VALUES ($1, 'rag_query', $2, $3, $4)`,
    [
      req.user!.id,
      question.substring(0, 200),
      ai.name,
      response.confidence === 'high' ? 0.9 : response.confidence === 'medium' ? 0.65 : 0.3,
    ]
  ).catch(() => {});

  res.json({
    answer: response.answer,
    sources: response.sources,
    confidence: response.confidence,
    model: ai.name,
    ai_active: ai.name !== 'disabled',
    responsible_ai_note:
      'Answers are grounded strictly in campus knowledge base documents. For official policy, consult your department or campus administrator.',
  });
}));

export { router as ragRoutes };
