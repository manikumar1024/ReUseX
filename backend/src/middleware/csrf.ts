import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { getConfig } from '../config/env';
import { CSRF_COOKIE_NAME } from '../services/sessionService';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Endpoints exempted from double-submit CSRF cookie check (public auth entrypoints protected by Google/origin checks)
const CSRF_EXEMPT_PATHS = new Set([
  '/api/auth/google/token',
  '/api/auth/migrate-legacy',
]);

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  if (CSRF_EXEMPT_PATHS.has(req.path) || CSRF_EXEMPT_PATHS.has(req.originalUrl.split('?')[0])) {
    next();
    return;
  }

  const config = getConfig();
  const hasSessionCookie = Boolean(req.cookies?.[config.sessionCookieName]);
  if (!hasSessionCookie) {
    next();
    return;
  }

  // Verify Origin header if present
  const origin = req.headers.origin;
  if (origin) {
    const normalizedOrigin = origin.replace(/\/+$/, '');
    const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin);
    if (!isLocalhost && !config.corsOrigins.includes(normalizedOrigin)) {
      res.status(403).json({ error: 'Cross-origin request blocked by CSRF policy', code: 'CSRF_ORIGIN_MISMATCH' });
      return;
    }
  }

  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
  const headerToken = (req.headers['x-csrf-token'] as string | undefined) || '';

  if (!cookieToken || !headerToken) {
    res.status(403).json({ error: 'Missing CSRF verification token', code: 'CSRF_TOKEN_MISSING' });
    return;
  }

  const cookieBuf = Buffer.from(cookieToken);
  const headerBuf = Buffer.from(headerToken);
  if (cookieBuf.length !== headerBuf.length || !crypto.timingSafeEqual(cookieBuf, headerBuf)) {
    res.status(403).json({ error: 'Invalid CSRF verification token', code: 'CSRF_TOKEN_INVALID' });
    return;
  }

  next();
}
