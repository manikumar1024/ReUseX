import { Router, Response } from 'express';
import { query } from '../config/database';
import { authenticate, AuthRequest, optionalAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { getDocumentedEmissionFactors } from '../services/sustainabilityService';

const router = Router();

// GET /api/impact — campus-wide sustainability & reuse analytics
router.get('/', optionalAuth, asyncHandler(async (req: AuthRequest, res: Response) => {
  const instId = req.user?.institution_id || null;
  const instFilter = instId ? 'AND institution_id = $1' : '';
  const params = instId ? [instId] : [];

  const [impactRes, loanRes, resourceRes, categoryRes] = await Promise.all([
    query(
      `SELECT
         COALESCE(SUM(ir.estimated_value), 0)::NUMERIC AS total_value_saved,
         COALESCE(SUM(ir.estimated_co2_kg), 0)::NUMERIC AS total_co2_kg,
         COALESCE(SUM(ir.estimated_material_kg), 0)::NUMERIC AS total_material_kg,
         COUNT(*) AS total_reuse_events,
         COUNT(*) FILTER (WHERE ir.measurement_type = 'unavailable') AS unquantified_events
       FROM impact_records ir
       JOIN loans l ON l.id = ir.loan_id
       WHERE l.status = 'returned' ${instId ? 'AND l.institution_id = $1' : ''}`,
      params
    ),
    query(
      `SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE status = 'returned') AS completed,
              COUNT(*) FILTER (WHERE status IN ('active','overdue')) AS active_or_overdue
       FROM loans WHERE 1=1 ${instFilter}`,
      params
    ),
    query(
      `SELECT COUNT(*) FILTER (WHERE borrow_count > 0) AS reused,
              COUNT(*) AS total
       FROM resources WHERE status != 'retired' ${instFilter}`,
      params
    ),
    query(
      `SELECT rc.name AS category, rc.slug,
              COUNT(DISTINCT l.id) AS completed_loans,
              COALESCE(SUM(ir.estimated_co2_kg), 0)::NUMERIC AS estimated_co2_kg,
              COALESCE(SUM(ir.estimated_material_kg), 0)::NUMERIC AS estimated_material_kg
       FROM resource_categories rc
       LEFT JOIN resources r ON r.category_id = rc.id AND r.status != 'retired' ${instId ? 'AND r.institution_id = $1' : ''}
       LEFT JOIN loans l ON l.resource_id = r.id AND l.status = 'returned'
       LEFT JOIN impact_records ir ON ir.loan_id = l.id
       GROUP BY rc.id, rc.name, rc.slug
       HAVING COUNT(DISTINCT l.id) > 0
       ORDER BY completed_loans DESC
       LIMIT 10`,
      params
    ),
  ]);

  const impact = impactRes.rows[0];
  const loans = loanRes.rows[0];
  const resources = resourceRes.rows[0];

  const completedLoans = parseInt(loans.completed || '0', 10);
  const totalResources = parseInt(resources.total || '0', 10);
  const reusedResources = parseInt(resources.reused || '0', 10);

  res.json({
    summary: {
      // Measured values (direct database counts)
      loans_completed: completedLoans,
      total_loans: parseInt(loans.total || '0', 10),
      active_loans: parseInt(loans.active_or_overdue || '0', 10),
      resources_reused: reusedResources,
      total_resources: totalResources,
      // Calculated values (derived from measured counts)
      utilization_rate_pct: totalResources > 0 ? Number(((reusedResources / totalResources) * 100).toFixed(1)) : 0,
      // Estimated values (category-specific emission & replacement assumptions)
      total_value_saved_inr: parseFloat(impact.total_value_saved || '0'),
      total_co2_kg_avoided: parseFloat(impact.total_co2_kg || '0'),
      total_material_kg_saved: parseFloat(impact.total_material_kg || '0'),
      purchases_avoided: completedLoans,
      items_diverted_from_disposal: reusedResources,
      unquantified_events: parseInt(impact.unquantified_events || '0', 10),
    },
    by_category: categoryRes.rows,
    methodology: {
      measured_metrics: ['loans_completed', 'total_loans', 'resources_reused', 'total_resources'],
      calculated_metrics: ['utilization_rate_pct'],
      estimated_metrics: ['total_co2_kg_avoided', 'total_material_kg_saved', 'total_value_saved_inr', 'purchases_avoided'],
      factors: getDocumentedEmissionFactors(),
    },
    note: 'Transaction counts are measured directly from completed returns. CO2, material weight, and avoided purchase values are category-specific estimates; categories without credible factors are excluded from CO2 totals.',
  });
}));

// GET /api/impact/my — personal sustainability impact
router.get('/my', authenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  const [result, loans, sharing] = await Promise.all([
    query(
      `SELECT
         COALESCE(SUM(estimated_value), 0)::NUMERIC AS value_saved,
         COALESCE(SUM(estimated_co2_kg), 0)::NUMERIC AS co2_kg,
         COALESCE(SUM(estimated_material_kg), 0)::NUMERIC AS material_kg,
         COUNT(*) AS reuse_events,
         COUNT(DISTINCT resource_id) AS unique_resources
       FROM impact_records
       WHERE user_id = $1`,
      [req.user!.id]
    ),
    query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM loans WHERE borrower_id = $1 AND status = 'returned'`,
      [req.user!.id]
    ),
    query<{ helped_users: string }>(
      `SELECT COUNT(DISTINCT borrower_id) AS helped_users FROM loans WHERE owner_id = $1 AND status = 'returned'`,
      [req.user!.id]
    ),
  ]);

  res.json({
    personal_impact: {
      value_saved_inr: parseFloat(result.rows[0]?.value_saved || '0'),
      co2_kg_avoided: parseFloat(result.rows[0]?.co2_kg || '0'),
      material_kg_saved: parseFloat(result.rows[0]?.material_kg || '0'),
      reuse_events: parseInt(result.rows[0]?.reuse_events || '0', 10),
      unique_resources_reused: parseInt(result.rows[0]?.unique_resources || '0', 10),
      successful_borrows: parseInt(loans.rows[0]?.count || '0', 10),
      users_helped: parseInt(sharing.rows[0]?.helped_users || '0', 10),
    },
  });
}));

// GET /api/impact/trend
router.get('/trend', optionalAuth, asyncHandler(async (req: AuthRequest, res: Response) => {
  const instId = req.user?.institution_id || null;
  const result = await query(
    `SELECT DATE_TRUNC('month', ir.created_at) AS month,
            COUNT(*) AS events,
            COALESCE(SUM(ir.estimated_value), 0)::NUMERIC AS value_saved,
            COALESCE(SUM(ir.estimated_co2_kg), 0)::NUMERIC AS co2_saved
     FROM impact_records ir
     JOIN loans l ON l.id = ir.loan_id
     WHERE ir.created_at > NOW() - INTERVAL '6 months'
       ${instId ? 'AND l.institution_id = $1' : ''}
     GROUP BY month
     ORDER BY month ASC`,
    instId ? [instId] : []
  );

  res.json({ trend: result.rows });
}));

export { router as impactRoutes };
