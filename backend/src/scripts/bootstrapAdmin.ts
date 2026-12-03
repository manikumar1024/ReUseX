import { PoolClient } from 'pg';
import pool, { withTransaction } from '../config/database';
import { getConfig } from '../config/env';

export async function promoteBootstrapAdmin(
  client: PoolClient,
  adminEmail: string,
  institutionId: string,
  institutionSlug: string
): Promise<string> {
  const userRes = await client.query<{ id: string }>(
    `INSERT INTO users (email, name, role, institution_id, is_verified, is_active, onboarding_completed)
     VALUES ($1, $2, 'campus_admin', $3, true, true, true)
     ON CONFLICT (email) DO UPDATE
     SET role = 'campus_admin',
         institution_id = EXCLUDED.institution_id,
         is_verified = true,
         is_active = true,
         onboarding_completed = true,
         updated_at = NOW()
     RETURNING id`,
    [adminEmail, adminEmail.split('@')[0], institutionId]
  );
  const userId = userRes.rows[0].id;

  await client.query(
    `INSERT INTO institution_memberships (user_id, institution_id, status, verification_method, institutional_email, requested_role, reviewed_at)
     VALUES ($1, $2, 'approved', 'admin_bootstrap', $3, 'student', NOW())
     ON CONFLICT (user_id, institution_id) DO UPDATE
     SET status = 'approved',
         verification_method = 'admin_bootstrap',
         reviewed_at = NOW(),
         updated_at = NOW()`,
    [userId, institutionId, adminEmail]
  );

  await client.query(
    `INSERT INTO audit_logs (user_id, institution_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'admin_bootstrapped', 'users', $1, $3)`,
    [userId, institutionId, JSON.stringify({ email: adminEmail, institution_slug: institutionSlug })]
  );

  return userId;
}

/**
 * Secure initial administrator & institution bootstrap script.
 * Usage:
 *   INITIAL_ADMIN_EMAIL="admin@university.edu" \
 *   INSTITUTION_NAME="State University" \
 *   INSTITUTION_DOMAINS="university.edu" \
 *   npm run admin:bootstrap
 */
async function runBootstrapAdmin() {
  getConfig();
  const adminEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const institutionName = process.env.INSTITUTION_NAME?.trim() || 'ReUseX Campus';
  const institutionSlug = (process.env.INSTITUTION_SLUG?.trim() || institutionName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'default-campus';
  const domains = (process.env.INSTITUTION_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

  if (!adminEmail || !adminEmail.includes('@')) {
    console.error('Error: INITIAL_ADMIN_EMAIL must be set to a valid email address.');
    process.exit(1);
  }

  await withTransaction(async (client) => {
    const instRes = await client.query<{ id: string }>(
      `INSERT INTO institutions (name, slug, allowed_domains, require_domain_match, is_active)
       VALUES ($1, $2, $3, $4, true)
       ON CONFLICT (slug) DO UPDATE
       SET name = EXCLUDED.name,
           allowed_domains = CASE
             WHEN array_length(EXCLUDED.allowed_domains, 1) > 0 THEN EXCLUDED.allowed_domains
             ELSE institutions.allowed_domains
           END,
           updated_at = NOW()
       RETURNING id`,
      [institutionName, institutionSlug, domains, domains.length > 0]
    );
    const institutionId = instRes.rows[0].id;

    const userId = await promoteBootstrapAdmin(client, adminEmail, institutionId, institutionSlug);

    console.log(`Bootstrapped campus_admin for ${adminEmail} in institution "${institutionName}" (${institutionSlug}).`);
    console.log('The administrator must sign in using Google OAuth with this verified email address.');
  });

  await pool.end();
}

if (require.main === module) {
  runBootstrapAdmin().catch(async (err) => {
    console.error('Admin bootstrap failed:', err);
    await pool.end().catch(() => {});
    process.exit(1);
  });
}
