import { query } from '../config/database';
import { getAIProvider, isSemanticEmbeddingActive } from '../ai';
import { RequirementExtraction } from '../ai/types';

const WEIGHTS = {
  functional: parseFloat(process.env.MATCH_WEIGHT_FUNCTIONAL || '0.35'),
  availability: parseFloat(process.env.MATCH_WEIGHT_AVAILABILITY || '0.20'),
  timing: parseFloat(process.env.MATCH_WEIGHT_TIMING || '0.15'),
  location: parseFloat(process.env.MATCH_WEIGHT_LOCATION || '0.10'),
  condition: parseFloat(process.env.MATCH_WEIGHT_CONDITION || '0.10'),
  reliability: parseFloat(process.env.MATCH_WEIGHT_RELIABILITY || '0.05'),
  sustainability: parseFloat(process.env.MATCH_WEIGHT_SUSTAINABILITY || '0.05'),
};

export interface ResourceCandidate {
  id: string;
  title: string;
  description: string;
  category: string;
  category_name?: string;
  category_slug?: string;
  resource_type: string;
  condition: string;
  status: string;
  location: string;
  building: string;
  mode: string;
  available_quantity: number;
  quantity?: number;
  available_from: string | null;
  available_until: string | null;
  owner_id: string;
  owner_name: string;
  owner_reliability: number;
  department_name: string | null;
  primary_image?: string | null;
  semantic_score: number;
}

export interface MatchResult extends ResourceCandidate {
  score: number;
  score_breakdown: Record<string, number>;
  explanation: string;
  explanation_points: string[];
  limitations: string[];
}

function passesHardConstraints(resource: ResourceCandidate, req: RequirementExtraction): boolean {
  if (resource.available_quantity <= 0) return false;
  if (resource.status !== 'available') return false;

  if (req.duration_days && resource.available_until) {
    const until = new Date(resource.available_until);
    const needed = new Date();
    needed.setDate(needed.getDate() + req.duration_days);
    if (until < needed) return false;
  }

  return true;
}

function scoreAvailability(resource: ResourceCandidate): number {
  if (resource.status === 'available' && resource.available_quantity > 0) return 95;
  return 0;
}

function scoreTiming(resource: ResourceCandidate, req: RequirementExtraction): number {
  if (!req.duration_days) return 80;
  if (!resource.available_until) return 75;
  const until = new Date(resource.available_until);
  const needed = new Date();
  needed.setDate(needed.getDate() + req.duration_days);
  if (until >= needed) return 95;
  const daysAvailable = Math.max(0, (until.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  return Math.max(30, (daysAvailable / req.duration_days) * 80);
}

function scoreLocation(resource: ResourceCandidate, req: RequirementExtraction): number {
  if (!req.preferred_location) return 75;
  const loc = `${resource.location || ''} ${resource.building || ''}`.toLowerCase();
  if (loc.includes(req.preferred_location.toLowerCase())) return 95;
  return 60;
}

function scoreCondition(condition: string): number {
  const scores: Record<string, number> = {
    excellent: 100,
    good: 85,
    fair: 65,
    poor: 40,
  };
  return scores[condition] || 70;
}

function scoreReliability(ownerReliability: number): number {
  return Math.min(100, Number(ownerReliability || 5) * 20);
}

function computeKeywordSimilarity(text: string, searchQuery: string): number {
  const textLower = text.toLowerCase();
  const queryWords = searchQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  if (queryWords.length === 0) return 0.3;
  const matches = queryWords.filter((w) => textLower.includes(w));
  return Math.max(0.15, (matches.length / queryWords.length) * 0.9);
}

export async function findMatches(
  requirement: RequirementExtraction,
  userId: string,
  limit = 10,
  institutionId?: string | null
): Promise<MatchResult[]> {
  const ai = getAIProvider();
  const searchTerm = `${requirement.resource_type} ${requirement.functional_requirements.join(' ')} ${requirement.purpose}`.trim();

  let candidates: ResourceCandidate[] = [];

  if (isSemanticEmbeddingActive()) {
    try {
      const { embedding } = await ai.generateEmbedding(searchTerm);
      if (embedding.length === 1536) {
        const params: unknown[] = [`[${embedding.join(',')}]`, userId, limit * 3];
        const instClause = institutionId ? `AND r.institution_id = $4` : '';
        if (institutionId) params.push(institutionId);

        const vectorQuery = `
          SELECT DISTINCT ON (r.id)
            r.id, r.title, r.description, rc.slug AS category, rc.name AS category_name, rc.slug AS category_slug,
            r.resource_type, r.condition, r.status, r.location, r.building, r.mode,
            r.available_quantity, r.quantity, r.available_from, r.available_until,
            r.owner_id, u.name AS owner_name, u.reliability_score AS owner_reliability,
            d.name AS department_name,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image,
            (1 - (re.embedding <=> $1::vector))::float AS semantic_score
          FROM resources r
          JOIN resource_embeddings re ON re.resource_id = r.id
          LEFT JOIN users u ON u.id = r.owner_id
          LEFT JOIN departments d ON d.id = r.department_id
          LEFT JOIN resource_categories rc ON rc.id = r.category_id
          WHERE r.status = 'available'
            AND r.owner_id != $2
            AND r.available_quantity > 0
            AND re.embedding IS NOT NULL
            ${instClause}
          ORDER BY r.id, semantic_score DESC
          LIMIT $3
        `;
        const res = await query<ResourceCandidate>(vectorQuery, params);
        candidates = res.rows;
      }
    } catch {
      // Fall back to deterministic FTS
    }
  }

  if (candidates.length === 0) {
    const tokens = searchTerm.toLowerCase().split(/\s+/).filter((w) => w.length > 2).slice(0, 5);
    const tokenPattern = tokens.length > 0 ? `%${tokens[0]}%` : `%${requirement.resource_type}%`;
    const params: unknown[] = [userId, searchTerm, tokenPattern, limit * 3];
    const instClause = institutionId ? `AND r.institution_id = $5` : '';
    if (institutionId) params.push(institutionId);

    const keywordQuery = `
      SELECT
        r.id, r.title, r.description, rc.slug AS category, rc.name AS category_name, rc.slug AS category_slug,
        r.resource_type, r.condition, r.status, r.location, r.building, r.mode,
        r.available_quantity, r.quantity, r.available_from, r.available_until,
        r.owner_id, u.name AS owner_name, u.reliability_score AS owner_reliability,
        d.name AS department_name,
        (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image,
        ts_rank(
          to_tsvector('english', COALESCE(r.title, '') || ' ' || COALESCE(r.description, '') || ' ' || COALESCE(r.resource_type, '')),
          plainto_tsquery('english', $2)
        )::float AS semantic_score
      FROM resources r
      LEFT JOIN users u ON u.id = r.owner_id
      LEFT JOIN departments d ON d.id = r.department_id
      LEFT JOIN resource_categories rc ON rc.id = r.category_id
      WHERE r.status = 'available'
        AND r.owner_id != $1
        AND r.available_quantity > 0
        ${instClause}
        AND (
          to_tsvector('english', COALESCE(r.title, '') || ' ' || COALESCE(r.description, '') || ' ' || COALESCE(r.resource_type, '')) @@ plainto_tsquery('english', $2)
          OR r.title ILIKE $3
          OR r.description ILIKE $3
          OR rc.slug = $2
        )
      ORDER BY semantic_score DESC, r.created_at DESC
      LIMIT $4
    `;
    const res = await query<ResourceCandidate>(keywordQuery, params);
    candidates = res.rows.map((row) => ({
      ...row,
      semantic_score: Math.max(
        Number(row.semantic_score || 0),
        computeKeywordSimilarity(`${row.title} ${row.description} ${row.resource_type || ''}`, searchTerm)
      ),
    }));
  }

  const filtered = candidates.filter((c) => passesHardConstraints(c, requirement));

  const scored: MatchResult[] = await Promise.all(
    filtered.map(async (resource) => {
      const sem = Math.min(1, Math.max(0, Number(resource.semantic_score || 0.3)));
      const avail = scoreAvailability(resource);
      const timing = scoreTiming(resource, requirement);
      const loc = scoreLocation(resource, requirement);
      const cond = scoreCondition(resource.condition);
      const rel = scoreReliability(resource.owner_reliability || 5);
      const sust = 85;

      const overall = Math.round(
        sem * 100 * WEIGHTS.functional +
          avail * WEIGHTS.availability +
          timing * WEIGHTS.timing +
          loc * WEIGHTS.location +
          cond * WEIGHTS.condition +
          rel * WEIGHTS.reliability +
          sust * WEIGHTS.sustainability
      );

      const explanationData = await ai.generateMatchExplanation(
        requirement,
        resource as unknown as Record<string, unknown>,
        sem
      );

      return {
        ...resource,
        score: Math.min(99, Math.max(1, overall)),
        score_breakdown: {
          functional_compatibility: Math.round(sem * 100),
          availability: Math.round(avail),
          timing: Math.round(timing),
          location: Math.round(loc),
          condition: Math.round(cond),
          reliability: Math.round(rel),
          sustainability_value: sust,
        },
        explanation: explanationData.explanation,
        explanation_points: explanationData.explanation_points,
        limitations: explanationData.limitations,
      };
    })
  );

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function semanticSearch(
  searchQuery: string,
  filters: {
    category?: string;
    mode?: string;
    condition?: string;
    department_id?: string;
    status?: string;
    institution_id?: string | null;
  } = {},
  userId?: string,
  limit = 20
): Promise<ResourceCandidate[]> {
  const ai = getAIProvider();
  const whereConditions = ["r.status = 'available'", 'r.available_quantity > 0'];
  const baseParams: unknown[] = [];

  const buildFilters = (startIdx: number) => {
    const clauses = [...whereConditions];
    const extraParams: unknown[] = [];
    let idx = startIdx;

    if (filters.institution_id) {
      clauses.push(`r.institution_id = $${idx++}`);
      extraParams.push(filters.institution_id);
    }
    if (userId) {
      clauses.push(`r.owner_id != $${idx++}`);
      extraParams.push(userId);
    }
    if (filters.category) {
      clauses.push(`rc.slug = $${idx++}`);
      extraParams.push(filters.category);
    }
    if (filters.mode) {
      clauses.push(`r.mode = $${idx++}`);
      extraParams.push(filters.mode);
    }
    if (filters.condition) {
      clauses.push(`r.condition = $${idx++}`);
      extraParams.push(filters.condition);
    }
    if (filters.department_id) {
      clauses.push(`r.department_id = $${idx++}`);
      extraParams.push(filters.department_id);
    }

    return { clauses, extraParams, nextIdx: idx };
  };

  if (isSemanticEmbeddingActive()) {
    try {
      const { embedding } = await ai.generateEmbedding(searchQuery);
      if (embedding.length === 1536) {
        const { clauses, extraParams, nextIdx } = buildFilters(2);
        const params: unknown[] = [`[${embedding.join(',')}]`, ...extraParams, limit];
        const q = `
          SELECT DISTINCT ON (r.id)
            r.id, r.title, r.description, rc.slug AS category, rc.name AS category_name, rc.slug AS category_slug,
            r.resource_type, r.condition, r.status, r.location, r.building, r.mode,
            r.available_quantity, r.quantity, r.available_from, r.available_until,
            r.owner_id, u.name AS owner_name, u.reliability_score AS owner_reliability,
            d.name AS department_name,
            (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image,
            (1 - (re.embedding <=> $1::vector))::float AS semantic_score
          FROM resources r
          JOIN resource_embeddings re ON re.resource_id = r.id
          LEFT JOIN users u ON u.id = r.owner_id
          LEFT JOIN departments d ON d.id = r.department_id
          LEFT JOIN resource_categories rc ON rc.id = r.category_id
          WHERE ${clauses.join(' AND ')}
            AND re.embedding IS NOT NULL
          ORDER BY r.id, semantic_score DESC
          LIMIT $${nextIdx}
        `;
        const res = await query<ResourceCandidate>(q, params);
        if (res.rows.length > 0) {
          return res.rows.sort((a, b) => Number(b.semantic_score) - Number(a.semantic_score));
        }
      }
    } catch {
      // Fall through to deterministic FTS
    }
  }

  // Deterministic PostgreSQL full-text + token search
  const tokens = searchQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 6);

  const { clauses, extraParams, nextIdx } = buildFilters(2);
  let idx = nextIdx;
  const ftsParams: unknown[] = [searchQuery, ...extraParams];

  const tokenClauses: string[] = [
    `to_tsvector('english', COALESCE(r.title, '') || ' ' || COALESCE(r.description, '') || ' ' || COALESCE(r.resource_type, '')) @@ plainto_tsquery('english', $1)`,
  ];

  if (tokens.length > 0) {
    for (const token of tokens) {
      tokenClauses.push(
        `r.title ILIKE $${idx} OR r.description ILIKE $${idx} OR COALESCE(r.resource_type, '') ILIKE $${idx} OR COALESCE(rc.name, '') ILIKE $${idx}`
      );
      ftsParams.push(`%${token}%`);
      idx++;
    }
  } else {
    tokenClauses.push(`r.title ILIKE $${idx} OR r.description ILIKE $${idx}`);
    ftsParams.push(`%${searchQuery.trim()}%`);
    idx++;
  }

  ftsParams.push(limit);

  const q2 = `
    SELECT r.id, r.title, r.description, rc.slug AS category, rc.name AS category_name, rc.slug AS category_slug,
           r.resource_type, r.condition, r.status, r.location, r.building, r.mode,
           r.available_quantity, r.quantity, r.available_from, r.available_until,
           r.owner_id, u.name AS owner_name, u.reliability_score AS owner_reliability,
           d.name AS department_name,
           (SELECT url FROM resource_images ri WHERE ri.resource_id = r.id AND ri.is_primary = true LIMIT 1) AS primary_image,
           ts_rank(
             to_tsvector('english', COALESCE(r.title, '') || ' ' || COALESCE(r.description, '') || ' ' || COALESCE(r.resource_type, '')),
             plainto_tsquery('english', $1)
           )::float AS semantic_score
    FROM resources r
    LEFT JOIN users u ON u.id = r.owner_id
    LEFT JOIN departments d ON d.id = r.department_id
    LEFT JOIN resource_categories rc ON rc.id = r.category_id
    WHERE ${clauses.join(' AND ')}
      AND (${tokenClauses.join(' OR ')})
    ORDER BY semantic_score DESC, r.created_at DESC
    LIMIT $${idx}
  `;
  const res = await query<ResourceCandidate>(q2, ftsParams);
  return res.rows.map((row) => ({
    ...row,
    semantic_score: Math.max(
      Number(row.semantic_score || 0),
      computeKeywordSimilarity(`${row.title} ${row.description} ${row.resource_type || ''}`, searchQuery)
    ),
  }));
}
