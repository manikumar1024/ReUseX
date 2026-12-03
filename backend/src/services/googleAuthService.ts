import crypto from 'crypto';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { getConfig } from '../config/env';
import { createError } from '../middleware/errorHandler';

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
}

export interface OAuthTransactionPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectTo: string;
  exp: number;
}

export interface LinkTransactionPayload {
  userId: string;
  sub: string;
  email: string;
  name: string;
  picture: string | null;
  exp: number;
}

export const OAUTH_TX_COOKIE = 'reusex_oauth_tx';
export const LINK_TX_COOKIE = 'reusex_link_tx';

type TestVerifierFn = (credentialOrCode: string) => Promise<VerifiedGoogleIdentity>;
let testVerifier: TestVerifierFn | null = null;

export function setTestGoogleVerifier(fn: TestVerifierFn | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Test Google verifier can only be registered when NODE_ENV=test');
  }
  testVerifier = fn;
}

export function isGoogleOAuthConfigured(): boolean {
  const cfg = getConfig();
  return Boolean(cfg.googleClientId && cfg.googleClientSecret && cfg.googleCallbackUrl);
}

export function isGoogleClientIdConfigured(): boolean {
  return Boolean(getConfig().googleClientId);
}

function getOAuthClient(): OAuth2Client {
  const cfg = getConfig();
  if (!cfg.googleClientId) {
    throw createError('Google authentication is not configured on this server.', 503, 'OAUTH_NOT_CONFIGURED');
  }
  return new OAuth2Client({
    clientId: cfg.googleClientId,
    clientSecret: cfg.googleClientSecret,
    redirectUri: cfg.googleCallbackUrl,
  });
}

export function signPayload<T extends object>(payload: T): string {
  const { sessionSecret } = getConfig();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', sessionSecret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedPayload<T extends { exp: number }>(token: string): T | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const { sessionSecret } = getConfig();
  const expectedSig = crypto.createHmac('sha256', sessionSecret).update(encoded).digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeRelativeRedirect(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '/app';
  const trimmed = raw.trim();
  // Prevent open redirects: must start with single '/', never '//' or protocol
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/app';
  }
  return trimmed;
}

export function buildGoogleAuthorizationRequest(redirectTo?: string): {
  authUrl: string;
  signedTx: string;
} {
  if (!isGoogleOAuthConfigured()) {
    throw createError(
      'Google Sign-In is not configured yet. Please set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_CALLBACK_URL.',
      503,
      'OAUTH_NOT_CONFIGURED'
    );
  }

  const client = getOAuthClient();
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  const authUrl = client.generateAuthUrl({
    access_type: 'online',
    scope: ['openid', 'email', 'profile'],
    state,
    nonce,
    prompt: 'select_account',
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  });

  const signedTx = signPayload<OAuthTransactionPayload>({
    state,
    nonce,
    codeVerifier,
    redirectTo: sanitizeRelativeRedirect(redirectTo),
    exp: Date.now() + 10 * 60 * 1000,
  });

  return { authUrl, signedTx };
}

function validateIdTokenPayload(
  payload: Record<string, unknown> | undefined,
  expectedNonce?: string
): VerifiedGoogleIdentity {
  const cfg = getConfig();
  if (!payload) {
    throw createError('Invalid Google identity credential.', 401, 'INVALID_GOOGLE_TOKEN');
  }

  const iss = String(payload.iss || '');
  if (iss !== 'accounts.google.com' && iss !== 'https://accounts.google.com') {
    throw createError('Untrusted identity token issuer.', 401, 'INVALID_ISSUER');
  }

  if (payload.aud !== cfg.googleClientId) {
    throw createError('Google token audience mismatch.', 401, 'INVALID_AUDIENCE');
  }

  if (expectedNonce && payload.nonce !== expectedNonce) {
    throw createError('Security nonce verification failed. Please retry signing in.', 401, 'INVALID_NONCE');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;

  if (!sub || !email) {
    throw createError('Google account did not return required identity claims.', 401, 'MISSING_CLAIMS');
  }

  if (!emailVerified) {
    throw createError('Your Google email address is not verified.', 403, 'EMAIL_NOT_VERIFIED');
  }

  const name = typeof payload.name === 'string' && payload.name.trim()
    ? payload.name.trim().slice(0, 200)
    : email.split('@')[0];

  const picture = typeof payload.picture === 'string' ? payload.picture.slice(0, 500) : null;

  return { sub, email, emailVerified, name, picture };
}

export async function exchangeGoogleCallbackCode(
  code: string,
  state: string,
  signedTxCookie: string
): Promise<{ identity: VerifiedGoogleIdentity; redirectTo: string }> {
  const tx = verifySignedPayload<OAuthTransactionPayload>(signedTxCookie);
  if (!tx) {
    throw createError('Your sign-in session expired or cookies are blocked. Please try again.', 400, 'OAUTH_STATE_EXPIRED');
  }

  const stateBuf = Buffer.from(state || '');
  const expectedBuf = Buffer.from(tx.state);
  if (stateBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(stateBuf, expectedBuf)) {
    throw createError('Security state verification failed. Please try signing in again.', 400, 'OAUTH_STATE_MISMATCH');
  }

  if (getConfig().allowTestAuth && testVerifier) {
    const identity = await testVerifier(code);
    return { identity, redirectTo: tx.redirectTo };
  }

  const cfg = getConfig();
  const client = getOAuthClient();

  let tokens;
  try {
    const tokenResponse = await client.getToken({
      code,
      codeVerifier: tx.codeVerifier,
      redirect_uri: cfg.googleCallbackUrl,
    });
    tokens = tokenResponse.tokens;
  } catch {
    throw createError('Failed to complete Google sign-in. Please try again.', 401, 'OAUTH_EXCHANGE_FAILED');
  }

  if (!tokens.id_token) {
    throw createError('Google did not return an identity token.', 401, 'MISSING_ID_TOKEN');
  }

  try {
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: cfg.googleClientId,
    });
    const identity = validateIdTokenPayload(ticket.getPayload() as Record<string, unknown> | undefined, tx.nonce);
    // Access and refresh tokens are intentionally discarded and never persisted
    return { identity, redirectTo: tx.redirectTo };
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode) throw err;
    throw createError('Google credential verification failed or expired.', 401, 'INVALID_GOOGLE_TOKEN');
  }
}

export async function verifyGoogleIdTokenCredential(credential: string): Promise<VerifiedGoogleIdentity> {
  const cfg = getConfig();

  if (cfg.allowTestAuth && testVerifier) {
    return testVerifier(credential);
  }

  if (!cfg.googleClientId) {
    throw createError('Google Sign-In is not configured on this server.', 503, 'OAUTH_NOT_CONFIGURED');
  }

  const client = getOAuthClient();
  try {
    const ticket = await client.verifyIdToken({
      idToken: credential,
      audience: cfg.googleClientId,
    });
    return validateIdTokenPayload(ticket.getPayload() as Record<string, unknown> | undefined);
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode) throw err;
    throw createError('Invalid or expired Google credential.', 401, 'INVALID_GOOGLE_TOKEN');
  }
}
