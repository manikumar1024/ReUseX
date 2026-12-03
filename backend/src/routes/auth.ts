import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, withTransaction } from '../config/database';
import { getConfig } from '../config/env';
import { asyncHandler, createError } from '../middleware/errorHandler';
import { authenticate, AuthRequest } from '../middleware/auth';
import {
  buildGoogleAuthorizationRequest,
  exchangeGoogleCallbackCode,
  isGoogleClientIdConfigured,
  isGoogleOAuthConfigured,
  LINK_TX_COOKIE,
  LinkTransactionPayload,
  OAUTH_TX_COOKIE,
  signPayload,
  VerifiedGoogleIdentity,
  verifyGoogleIdTokenCredential,
  verifySignedPayload,
} from '../services/googleAuthService';
import { createSession, CSRF_COOKIE_NAME, revokeSession, setCsrfCookie } from '../services/sessionService';

const router = Router();

const SELF_REQUESTED_ROLES = ['student', 'faculty', 'lab_manager', 'club_org'] as const;

const GoogleTokenSchema = z.object({
  credential: z.string().min(10, 'Invalid Google credential'),
});

const LegacyLinkSchema = z.object({
  password: z.string().min(1, 'Password is required to verify account ownership'),
});

const OnboardingSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(200),
  institution_id: z.string().uuid('Please select a valid institution'),
  department_id: z.string().uuid().optional().nullable().or(z.literal('')).transform((v) => v || null),
  requested_role: z.enum(SELF_REQUESTED_ROLES).default('student'),
  institutional_email: z.string().email().optional().nullable().or(z.literal('')).transform((v) => (v ? v.toLowerCase() : null)),
  building: z.string().trim().max(100).optional().nullable().transform((v) => v || null),
  room_number: z.string().trim().max(50).optional().nullable().transform((v) => v || null),
  bio: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
  notes: z.string().trim().max(500).optional().nullable().transform((v) => v || null),
});

const UpdateProfileSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  bio: z.string().trim().max(1000).optional().nullable(),
  contact_number: z.string().trim().max(30).optional().nullable(),
  building: z.string().trim().max(100).optional().nullable(),
  room_number: z.string().trim().max(50).optional().nullable(),
  department_id: z.string().uuid().optional().nullable(),
});

function setOAuthTxCookie(res: Response, name: string, value: string, maxAgeMs = 10 * 60 * 1000): void {
  const cfg = getConfig();
  res.cookie(name, value, {
    httpOnly: true,
    secure: cfg.nodeEnv === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
  });
}

async function resolveOrCreateGoogleUser(
  identity: VerifiedGoogleIdentity
): Promise<
  | { status: 'authenticated'; userId: string; isNewUser: boolean; onboardingCompleted: boolean }
  | { status: 'link_required'; linkToken: string; email: string }
> {
  return withTransaction(async (client) => {
    // 1. Primary lookup by immutable Google subject (`sub`)
    const bySub = await client.query<{
      user_id: string;
      is_active: boolean;
      onboarding_completed: boolean;
    }>(
      `SELECT ui.user_id, u.is_active, u.onboarding_completed
       FROM user_identities ui
       JOIN users u ON u.id = ui.user_id
       WHERE ui.provider = 'google' AND ui.provider_subject = $1
       LIMIT 1`,
      [identity.sub]
    );

    if (bySub.rows[0]) {
      const existing = bySub.rows[0];
      if (!existing.is_active) {
        throw createError('Your account has been suspended or deactivated. Contact your campus administrator.', 403, 'ACCOUNT_SUSPENDED');
      }

      await client.query(
        `UPDATE user_identities SET email = $1, email_verified = $2, last_login_at = NOW()
         WHERE provider = 'google' AND provider_subject = $3`,
        [identity.email, identity.emailVerified, identity.sub]
      );
      await client.query(
        `UPDATE users SET last_login_at = NOW(), avatar_url = COALESCE(avatar_url, $1) WHERE id = $2`,
        [identity.picture, existing.user_id]
      );

      return {
        status: 'authenticated',
        userId: existing.user_id,
        isNewUser: false,
        onboardingCompleted: existing.onboarding_completed,
      };
    }

    // 2. Check if an account already exists with this email
    const byEmail = await client.query<{
      id: string;
      email: string;
      password_hash: string | null;
      is_active: boolean;
    }>(
      'SELECT id, email, password_hash, is_active FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [identity.email]
    );

    if (byEmail.rows[0]) {
      const existingUser = byEmail.rows[0];
      if (!existingUser.is_active) {
        throw createError('This account has been suspended or deactivated.', 403, 'ACCOUNT_SUSPENDED');
      }

      // Check if a different Google subject is already bound to this user
      const otherIdentity = await client.query<{ provider_subject: string }>(
        "SELECT provider_subject FROM user_identities WHERE user_id = $1 AND provider = 'google' LIMIT 1",
        [existingUser.id]
      );

      if (otherIdentity.rows[0]) {
        throw createError(
          'An account with this email is already linked to a different Google account. Contact your campus administrator.',
          409,
          'ACCOUNT_CONFLICT'
        );
      }

      // Existing legacy account without a Google link: require ownership proof before linking
      if (existingUser.password_hash) {
        const linkToken = signPayload<LinkTransactionPayload>({
          userId: existingUser.id,
          sub: identity.sub,
          email: identity.email,
          name: identity.name,
          picture: identity.picture,
          exp: Date.now() + 10 * 60 * 1000,
        });
        return { status: 'link_required', linkToken, email: existingUser.email };
      }

      throw createError(
        'This account exists without a Google link. Please ask your campus administrator to verify and link your account.',
        409,
        'ADMIN_LINK_REQUIRED'
      );
    }

    // 3. Brand-new user: automatically create user + Google identity (never grant privileged roles!)
    const emailDomain = identity.email.split('@')[1]?.toLowerCase() || '';
    const domainMatch = await client.query<{ id: string }>(
      `SELECT id FROM institutions
       WHERE is_active = true AND $1 = ANY(allowed_domains)
       ORDER BY created_at ASC LIMIT 1`,
      [emailDomain]
    );

    const matchedInstitutionId = domainMatch.rows[0]?.id || null;

    const newUserRes = await client.query<{ id: string }>(
      `INSERT INTO users (
         email, password_hash, name, role, institution_id, avatar_url,
         is_verified, is_active, onboarding_completed, last_login_at
       )
       VALUES ($1, NULL, $2, 'student', $3, $4, $5, true, false, NOW())
       RETURNING id`,
      [identity.email, identity.name, matchedInstitutionId, identity.picture, Boolean(matchedInstitutionId)]
    );
    const userId = newUserRes.rows[0].id;

    await client.query(
      `INSERT INTO user_identities (user_id, provider, provider_subject, email, email_verified)
       VALUES ($1, 'google', $2, $3, $4)`,
      [userId, identity.sub, identity.email, identity.emailVerified]
    );

    if (matchedInstitutionId) {
      await client.query(
        `INSERT INTO institution_memberships (
           user_id, institution_id, status, verification_method, institutional_email, requested_role, reviewed_at
         )
         VALUES ($1, $2, 'approved', 'domain_match', $3, 'student', NOW())`,
        [userId, matchedInstitutionId, identity.email]
      );
    }

    await client.query(
      `INSERT INTO audit_logs (user_id, institution_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'user_registered_google', 'users', $1, $3)`,
      [userId, matchedInstitutionId, JSON.stringify({ domain_matched: Boolean(matchedInstitutionId) })]
    );

    return {
      status: 'authenticated',
      userId,
      isNewUser: true,
      onboardingCompleted: false,
    };
  });
}

// GET /api/auth/config — public auth configuration status (never exposes secrets)
router.get('/config', (_req: Request, res: Response) => {
  const cfg = getConfig();
  res.json({
    google_oauth_enabled: isGoogleOAuthConfigured(),
    google_gis_enabled: isGoogleClientIdConfigured(),
    google_client_id: cfg.googleClientId || null,
  });
});

// GET /api/auth/institutions — list active institutions & their departments for onboarding
router.get('/institutions', asyncHandler(async (_req: Request, res: Response) => {
  const [instRes, deptRes] = await Promise.all([
    query(
      `SELECT id, name, slug, allowed_domains, require_domain_match
       FROM institutions WHERE is_active = true ORDER BY name ASC`
    ),
    query(
      `SELECT id, name, code, building, institution_id
       FROM departments ORDER BY name ASC`
    ),
  ]);
  res.json({ institutions: instRes.rows, departments: deptRes.rows });
}));

// GET /api/auth/google/start — initiates OAuth 2.0 Authorization Code + PKCE + State + Nonce flow
router.get('/google/start', (req: Request, res: Response) => {
  const cfg = getConfig();
  const redirectParam = typeof req.query.redirect === 'string' ? req.query.redirect : '/app';

  try {
    const { authUrl, signedTx } = buildGoogleAuthorizationRequest(redirectParam);
    setOAuthTxCookie(res, OAUTH_TX_COOKIE, signedTx);
    res.redirect(authUrl);
  } catch (err) {
    const appErr = err as { message?: string; code?: string };
    const code = appErr.code || 'OAUTH_ERROR';
    const message = appErr.message || 'Google sign-in is unavailable.';
    res.redirect(`${cfg.frontendUrl}/login?auth_error=${encodeURIComponent(code)}&message=${encodeURIComponent(message)}`);
  }
});

// GET /api/auth/google/callback — OAuth callback from Google
router.get('/google/callback', asyncHandler(async (req: Request, res: Response) => {
  const cfg = getConfig();
  const { code, state, error: oauthError } = req.query as Record<string, string | undefined>;
  const signedTxCookie = req.cookies?.[OAUTH_TX_COOKIE] as string | undefined;

  res.clearCookie(OAUTH_TX_COOKIE, {
    httpOnly: true,
    secure: cfg.nodeEnv === 'production',
    sameSite: 'lax',
    path: '/',
  });

  if (oauthError) {
    const mappedCode = oauthError === 'access_denied' ? 'OAUTH_CANCELLED' : 'OAUTH_FAILED';
    const friendly = oauthError === 'access_denied'
      ? 'Google sign-in was cancelled. You can try again whenever you are ready.'
      : 'Google sign-in could not be completed. Please try again.';
    res.redirect(`${cfg.frontendUrl}/login?auth_error=${mappedCode}&message=${encodeURIComponent(friendly)}`);
    return;
  }

  if (!code || !state || !signedTxCookie) {
    res.redirect(
      `${cfg.frontendUrl}/login?auth_error=OAUTH_STATE_EXPIRED&message=${encodeURIComponent('Sign-in session expired or cookies are blocked. Please allow cookies and retry.')}`
    );
    return;
  }

  try {
    const { identity, redirectTo } = await exchangeGoogleCallbackCode(code, state, signedTxCookie);
    const outcome = await resolveOrCreateGoogleUser(identity);

    if (outcome.status === 'link_required') {
      setOAuthTxCookie(res, LINK_TX_COOKIE, outcome.linkToken);
      res.redirect(`${cfg.frontendUrl}/auth/link-account?email=${encodeURIComponent(outcome.email)}`);
      return;
    }

    await createSession(outcome.userId, req, res);
    const dest = outcome.onboardingCompleted ? redirectTo : '/onboarding';
    res.redirect(`${cfg.frontendUrl}${dest}`);
  } catch (err) {
    const appErr = err as { code?: string; message?: string };
    const errCode = appErr.code || 'OAUTH_FAILED';
    const errMsg = appErr.message || 'Authentication failed. Please try again.';
    res.redirect(`${cfg.frontendUrl}/login?auth_error=${encodeURIComponent(errCode)}&message=${encodeURIComponent(errMsg)}`);
  }
}));

// POST /api/auth/google/token — verifies Google Identity Services credential (ID token)
router.post('/google/token', asyncHandler(async (req: Request, res: Response) => {
  const parsed = GoogleTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const identity = await verifyGoogleIdTokenCredential(parsed.data.credential);
  const outcome = await resolveOrCreateGoogleUser(identity);

  if (outcome.status === 'link_required') {
    setOAuthTxCookie(res, LINK_TX_COOKIE, outcome.linkToken);
    res.status(409).json({
      code: 'LINK_REQUIRED',
      error: 'An existing ReUseX account uses this email. Please verify your legacy password once to link Google Sign-In.',
      email: outcome.email,
    });
    return;
  }

  await createSession(outcome.userId, req, res);

  const userRes = await query(
    `SELECT u.id, u.email, u.name, u.role, u.department_id, d.name AS department_name,
            u.institution_id, i.name AS institution_name,
            COALESCE(im.status, CASE WHEN u.is_verified THEN 'approved' ELSE 'none' END) AS membership_status,
            u.avatar_url, u.is_verified, u.is_active, u.onboarding_completed, u.reliability_score
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN institutions i ON i.id = u.institution_id
     LEFT JOIN institution_memberships im ON im.user_id = u.id AND im.institution_id = u.institution_id
     WHERE u.id = $1`,
    [outcome.userId]
  );

  res.json({
    user: userRes.rows[0],
    is_new_user: outcome.isNewUser,
    requires_onboarding: !outcome.onboardingCompleted,
  });
}));

// POST /api/auth/migrate-legacy — proves ownership of a pre-Google legacy account before linking Google sub
router.post('/migrate-legacy', asyncHandler(async (req: Request, res: Response) => {
  const parsed = LegacyLinkSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const signedLinkCookie = req.cookies?.[LINK_TX_COOKIE] as string | undefined;
  const linkTx = signedLinkCookie ? verifySignedPayload<LinkTransactionPayload>(signedLinkCookie) : null;
  if (!linkTx) {
    throw createError('Account linking session expired. Please sign in with Google again.', 400, 'LINK_EXPIRED');
  }

  const userRes = await query<{
    id: string;
    password_hash: string | null;
    is_active: boolean;
    onboarding_completed: boolean;
    institution_id: string | null;
  }>(
    'SELECT id, password_hash, is_active, onboarding_completed, institution_id FROM users WHERE id = $1 LIMIT 1',
    [linkTx.userId]
  );

  const legacyUser = userRes.rows[0];
  if (!legacyUser || !legacyUser.is_active) {
    throw createError('Account not found or suspended.', 403, 'ACCOUNT_SUSPENDED');
  }
  if (!legacyUser.password_hash) {
    throw createError('Legacy password verification is unavailable for this account. Contact an administrator.', 400, 'NO_LEGACY_PASSWORD');
  }

  const passwordValid = await bcrypt.compare(parsed.data.password, legacyUser.password_hash);
  if (!passwordValid) {
    throw createError('Incorrect legacy password. Please try again or contact your campus administrator.', 401, 'INVALID_LEGACY_PASSWORD');
  }

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO user_identities (user_id, provider, provider_subject, email, email_verified)
       VALUES ($1, 'google', $2, $3, true)
       ON CONFLICT (user_id, provider) DO NOTHING`,
      [legacyUser.id, linkTx.sub, linkTx.email]
    );

    // Retire legacy password hash after successful migration to Google identity
    await client.query(
      `UPDATE users
       SET password_hash = NULL,
           avatar_url = COALESCE(avatar_url, $1),
           last_login_at = NOW(),
           updated_at = NOW()
       WHERE id = $2`,
      [linkTx.picture, legacyUser.id]
    );

    await client.query(
      `INSERT INTO audit_logs (user_id, institution_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'legacy_account_migrated', 'users', $1, $3)`,
      [legacyUser.id, legacyUser.institution_id, JSON.stringify({ email: linkTx.email })]
    );
  });

  const cfg = getConfig();
  res.clearCookie(LINK_TX_COOKIE, {
    httpOnly: true,
    secure: cfg.nodeEnv === 'production',
    sameSite: 'lax',
    path: '/',
  });

  await createSession(legacyUser.id, req, res);

  res.json({
    message: 'Google account linked successfully. Password login has been retired for your security.',
    requires_onboarding: !legacyUser.onboarding_completed,
  });
}));

// POST /api/auth/onboarding — complete profile & request/verify campus membership
router.post('/onboarding', authenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = OnboardingSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const data = parsed.data;
  const userId = req.user!.id;

  const instRes = await query<{
    id: string;
    name: string;
    allowed_domains: string[];
    require_domain_match: boolean;
    is_active: boolean;
  }>(
    'SELECT id, name, allowed_domains, require_domain_match, is_active FROM institutions WHERE id = $1 LIMIT 1',
    [data.institution_id]
  );

  const institution = instRes.rows[0];
  if (!institution || !institution.is_active) {
    throw createError('Selected institution is not available.', 404, 'INSTITUTION_NOT_FOUND');
  }

  if (data.department_id) {
    const deptCheck = await query('SELECT id FROM departments WHERE id = $1', [data.department_id]);
    if (!deptCheck.rows[0]) {
      throw createError('Selected department was not found.', 400, 'DEPARTMENT_NOT_FOUND');
    }
  }

  const userEmail = req.user!.email.toLowerCase();
  const googleDomain = userEmail.split('@')[1] || '';
  const isDomainVerified = institution.allowed_domains.some(
    (d) => d.toLowerCase() === googleDomain
  );

  // Domain match grants basic student/member verification only. Privileged role requests require admin approval.
  const membershipStatus: 'approved' | 'pending' = isDomainVerified ? 'approved' : 'pending';
  const verificationMethod = isDomainVerified ? 'domain_match' : 'manual_approval';

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE users
       SET name = $1,
           institution_id = $2,
           department_id = $3,
           building = $4,
           room_number = $5,
           bio = $6,
           is_verified = $7,
           onboarding_completed = true,
           updated_at = NOW()
       WHERE id = $8`,
      [
        data.name,
        institution.id,
        data.department_id,
        data.building,
        data.room_number,
        data.bio,
        membershipStatus === 'approved',
        userId,
      ]
    );

    await client.query(
      `INSERT INTO institution_memberships (
         user_id, institution_id, department_id, status, verification_method,
         institutional_email, requested_role, notes, reviewed_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (user_id, institution_id) DO UPDATE
       SET department_id = EXCLUDED.department_id,
           status = CASE
             WHEN institution_memberships.status = 'approved' THEN 'approved'
             ELSE EXCLUDED.status
           END,
           verification_method = CASE
             WHEN institution_memberships.status = 'approved' THEN institution_memberships.verification_method
             ELSE EXCLUDED.verification_method
           END,
           institutional_email = COALESCE(EXCLUDED.institutional_email, institution_memberships.institutional_email),
           requested_role = EXCLUDED.requested_role,
           notes = COALESCE(EXCLUDED.notes, institution_memberships.notes),
           updated_at = NOW()`,
      [
        userId,
        institution.id,
        data.department_id,
        membershipStatus,
        verificationMethod,
        data.institutional_email || userEmail,
        data.requested_role,
        data.notes,
        membershipStatus === 'approved' ? new Date() : null,
      ]
    );

    // Notify campus admins if manual membership approval or privileged role review is needed
    if (membershipStatus === 'pending' || data.requested_role !== 'student') {
      const admins = await client.query<{ id: string }>(
        `SELECT id FROM users
         WHERE role = 'campus_admin' AND is_active = true
           AND (institution_id = $1 OR institution_id IS NULL)`,
        [institution.id]
      );
      for (const admin of admins.rows) {
        await client.query(
          `INSERT INTO notifications (user_id, type, title, message, data)
           VALUES ($1, 'membership_request', 'Campus Membership Verification', $2, $3)`,
          [
            admin.id,
            `${data.name} (${userEmail}) requested ${data.requested_role.replace(/_/g, ' ')} membership at ${institution.name}.`,
            JSON.stringify({ requester_id: userId, institution_id: institution.id }),
          ]
        );
      }
    }
  });

  const updatedRes = await query(
    `SELECT u.id, u.email, u.name, u.role, u.department_id, d.name AS department_name,
            u.institution_id, i.name AS institution_name,
            im.status AS membership_status, im.requested_role,
            u.avatar_url, u.bio, u.contact_number, u.building, u.room_number,
            u.is_verified, u.is_active, u.onboarding_completed, u.reliability_score,
            u.total_loans, u.successful_returns, u.created_at
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN institutions i ON i.id = u.institution_id
     LEFT JOIN institution_memberships im ON im.user_id = u.id AND im.institution_id = u.institution_id
     WHERE u.id = $1`,
    [userId]
  );

  res.json({
    message: membershipStatus === 'approved'
      ? 'Onboarding complete! Your campus membership is verified.'
      : 'Onboarding saved! Your campus membership request is pending administrator approval.',
    user: updatedRes.rows[0],
  });
}));

// GET /api/auth/me — restores session & returns profile + membership state
router.get('/me', authenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  // Ensure CSRF cookie is present on refresh without rotating an existing token
  if (!req.cookies?.[CSRF_COOKIE_NAME]) {
    setCsrfCookie(res);
  }

  const result = await query(
    `SELECT u.id, u.email, u.name, u.role, u.department_id, d.name AS department_name,
            u.institution_id, i.name AS institution_name,
            COALESCE(im.status, CASE WHEN u.is_verified THEN 'approved' ELSE 'none' END) AS membership_status,
            im.requested_role,
            u.avatar_url, u.bio, u.contact_number, u.building, u.room_number,
            u.reliability_score, u.total_loans, u.successful_returns,
            u.is_verified, u.is_active, u.onboarding_completed, u.created_at
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN institutions i ON i.id = u.institution_id
     LEFT JOIN institution_memberships im ON im.user_id = u.id AND im.institution_id = u.institution_id
     WHERE u.id = $1`,
    [req.user!.id]
  );

  if (!result.rows[0]) {
    throw createError('User not found', 404, 'USER_NOT_FOUND');
  }
  res.json({ user: result.rows[0] });
}));

// PATCH /api/auth/me — update own safe profile fields (validated, no role/institution escalation)
router.patch('/me', authenticate, asyncHandler(async (req: AuthRequest, res: Response) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    throw parsed.error;
  }

  const { name, bio, contact_number, building, room_number, department_id } = parsed.data;
  const result = await query(
    `UPDATE users
     SET name = COALESCE($1, name),
         bio = CASE WHEN $2::text IS NOT NULL THEN $2 ELSE bio END,
         contact_number = CASE WHEN $3::text IS NOT NULL THEN $3 ELSE contact_number END,
         building = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE building END,
         room_number = CASE WHEN $5::text IS NOT NULL THEN $5 ELSE room_number END,
         department_id = CASE WHEN $6::uuid IS NOT NULL THEN $6 ELSE department_id END,
         updated_at = NOW()
     WHERE id = $7
     RETURNING id, email, name, role, department_id, institution_id, bio, contact_number, building, room_number, avatar_url, onboarding_completed, is_verified`,
    [
      name ?? null,
      bio === undefined ? null : bio,
      contact_number === undefined ? null : contact_number,
      building === undefined ? null : building,
      room_number === undefined ? null : room_number,
      department_id === undefined ? null : department_id,
      req.user!.id,
    ]
  );

  res.json({ user: result.rows[0] });
}));

// POST /api/auth/logout — invalidates current server session & clears cookies
router.post('/logout', asyncHandler(async (req: Request, res: Response) => {
  await revokeSession(req, res);
  res.json({ message: 'Signed out successfully' });
}));

export { router as authRoutes };
