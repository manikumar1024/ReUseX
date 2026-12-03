import { Request, Response, NextFunction } from 'express';
import { getConfig } from '../config/env';
import { AuthenticatedUser, resolveSessionUser } from '../services/sessionService';

export type AuthUser = AuthenticatedUser;

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const config = getConfig();
  const token = req.cookies?.[config.sessionCookieName] as string | undefined;

  if (!token) {
    res.status(401).json({
      error: 'Authentication required. Please sign in with Google.',
      code: 'AUTHENTICATION_REQUIRED',
    });
    return;
  }

  try {
    const user = await resolveSessionUser(token);
    if (!user) {
      res.clearCookie(config.sessionCookieName, {
        httpOnly: true,
        secure: config.nodeEnv === 'production',
        sameSite: 'lax',
        path: '/',
      });
      res.status(401).json({
        error: 'Your session has expired. Please sign in again.',
        code: 'SESSION_EXPIRED',
      });
      return;
    }

    if (!user.is_active || user.membership_status === 'suspended') {
      res.status(403).json({
        error: 'Your account has been suspended or deactivated. Contact your campus administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
      return;
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  const config = getConfig();
  const token = req.cookies?.[config.sessionCookieName] as string | undefined;
  if (!token) {
    next();
    return;
  }

  try {
    const user = await resolveSessionUser(token);
    if (user && user.is_active && user.membership_status !== 'suspended') {
      req.user = user;
    }
  } catch {
    // Ignore optional auth errors
  }
  next();
};

export const requireVerifiedMember = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required', code: 'AUTHENTICATION_REQUIRED' });
    return;
  }

  if (req.user.membership_status === 'approved' && req.user.institution_id) {
    next();
    return;
  }

  if (req.user.membership_status === 'pending') {
    res.status(403).json({
      error: 'Your campus membership is awaiting administrator verification.',
      code: 'CAMPUS_MEMBERSHIP_PENDING',
    });
    return;
  }

  if (req.user.membership_status === 'rejected') {
    res.status(403).json({
      error: 'Your campus membership request was not approved.',
      code: 'CAMPUS_MEMBERSHIP_REJECTED',
    });
    return;
  }

  res.status(403).json({
    error: 'Please complete campus onboarding and verification first.',
    code: 'CAMPUS_MEMBERSHIP_REQUIRED',
  });
};

export const authorize = (...roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required', code: 'AUTHENTICATION_REQUIRED' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions', code: 'INSUFFICIENT_PERMISSIONS' });
      return;
    }
    if (
      ['campus_admin', 'department_admin', 'faculty', 'lab_manager'].includes(req.user.role) &&
      (req.user.membership_status !== 'approved' || !req.user.institution_id)
    ) {
      res.status(403).json({
        error: 'Approved institutional membership is required for staff access.',
        code: 'CAMPUS_MEMBERSHIP_REQUIRED',
      });
      return;
    }
    next();
  };
};
