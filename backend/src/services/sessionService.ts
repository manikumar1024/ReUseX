import crypto from 'crypto';
import { Request, Response } from 'express';
import { query } from '../config/database';
import { getConfig } from '../config/env';

export const CSRF_COOKIE_NAME = 'reusex_csrf';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'faculty' | 'department_admin' | 'lab_manager' | 'club_org' | 'campus_admin';
  department_id: string | null;
  department_name: string | null;
  institution_id: string | null;
  institution_name: string | null;
  membership_status: 'pending' | 'approved' | 'rejected' | 'suspended' | 'none';
  avatar_url: string | null;
  is_verified: boolean;
  is_active: boolean;
  onboarding_completed: boolean;
  reliability_score: number;
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  const { sessionSecret } = getConfig();
  return crypto.createHmac('sha256', sessionSecret).update(rawToken).digest('hex');
}

function cookieBaseOptions() {
  const config = getConfig();
  return {
    secure: config.nodeEnv === 'production',
    sameSite: 'lax' as const,
    path: '/',
  };
}

export function setCsrfCookie(res: Response): string {
  const csrfToken = generateOpaqueToken(24);
  const config = getConfig();
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    ...cookieBaseOptions(),
    httpOnly: false,
    maxAge: config.sessionTtlDays * 24 * 60 * 60 * 1000,
  });
  return csrfToken;
}

export async function createSession(userId: string, req: Request, res: Response): Promise<void> {
  const config = getConfig();

  // Rotate: revoke any prior session cookie presented by this client
  const existingCookie = req.cookies?.[config.sessionCookieName] as string | undefined;
  if (existingCookie) {
    const oldHash = hashSessionToken(existingCookie);
    await query('UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL', [oldHash]);
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000);

  const ipAddress = (req.ip || req.socket.remoteAddress || '').slice(0, 64) || null;
  const userAgent = (req.headers['user-agent'] || '').slice(0, 500) || null;

  await query(
    `INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, tokenHash, expiresAt, ipAddress, userAgent]
  );

  res.cookie(config.sessionCookieName, rawToken, {
    ...cookieBaseOptions(),
    httpOnly: true,
    expires: expiresAt,
  });

  setCsrfCookie(res);
}

export async function revokeSession(req: Request, res: Response): Promise<void> {
  const config = getConfig();
  const rawToken = req.cookies?.[config.sessionCookieName] as string | undefined;
  if (rawToken) {
    const tokenHash = hashSessionToken(rawToken);
    await query('UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash]);
  }

  res.clearCookie(config.sessionCookieName, { ...cookieBaseOptions(), httpOnly: true });
  res.clearCookie(CSRF_COOKIE_NAME, { ...cookieBaseOptions(), httpOnly: false });
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  await query('UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}

export async function resolveSessionUser(rawToken: string): Promise<AuthenticatedUser | null> {
  const tokenHash = hashSessionToken(rawToken);
  const result = await query<{
    id: string;
    email: string;
    name: string;
    role: AuthenticatedUser['role'];
    department_id: string | null;
    department_name: string | null;
    institution_id: string | null;
    institution_name: string | null;
    membership_status: AuthenticatedUser['membership_status'] | null;
    avatar_url: string | null;
    is_verified: boolean;
    is_active: boolean;
    onboarding_completed: boolean;
    reliability_score: string | number;
    session_id: string;
  }>(
    `SELECT u.id, u.email, u.name, u.role, u.department_id, d.name AS department_name,
            u.institution_id, i.name AS institution_name,
            im.status AS membership_status,
            u.avatar_url, u.is_verified, u.is_active, u.onboarding_completed, u.reliability_score,
            s.id AS session_id
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN institutions i ON i.id = u.institution_id
     LEFT JOIN institution_memberships im ON im.user_id = u.id AND im.institution_id = u.institution_id
     WHERE s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );

  const row = result.rows[0];
  if (!row) return null;

  // Touch last_seen_at asynchronously without blocking request
  query('UPDATE sessions SET last_seen_at = NOW() WHERE id = $1', [row.session_id]).catch(() => {});

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    department_id: row.department_id,
    department_name: row.department_name,
    institution_id: row.institution_id,
    institution_name: row.institution_name,
    membership_status: row.membership_status || (row.is_verified ? 'approved' : 'none'),
    avatar_url: row.avatar_url,
    is_verified: row.is_verified,
    is_active: row.is_active,
    onboarding_completed: row.onboarding_completed,
    reliability_score: Number(row.reliability_score ?? 5),
  };
}
