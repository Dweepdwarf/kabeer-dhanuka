import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ code: 'UNAUTHORIZED', error: 'Sign in required to access memories.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ code: 'UNAUTHORIZED', error: 'Authentication token is empty.' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ code: 'UNAUTHORIZED', error: 'Your session expired. Please sign in again.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next();
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
  } catch (error) {
    console.error('Optional auth token verification failed:', error);
  }
  next();
};

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLoopbackRequest(req: Request): boolean {
  const remote = req.socket?.remoteAddress ?? '';
  const forwarded = typeof req.headers['x-forwarded-for'] === 'string'
    ? req.headers['x-forwarded-for'].split(',')[0].trim()
    : '';
  if (forwarded && !LOOPBACK_IPS.has(forwarded)) return false;
  return LOOPBACK_IPS.has(remote);
}

/**
 * Protects sensitive local/PC control routes:
 * - Always verifies Firebase Bearer token when supplied.
 * - Rejects unauthenticated non-loopback requests in production or when
 *   VISION_REQUIRE_AUTH=true so deployed instances cannot be controlled anonymously.
 * - Allows unauthenticated local loopback access during single-user dev/desktop use.
 */
export const requireHostedAuthOrLocal = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ code: 'UNAUTHORIZED', error: 'Authentication token is empty.' });
      return;
    }
    try {
      req.user = await adminAuth.verifyIdToken(token);
      next();
      return;
    } catch {
      res.status(401).json({ code: 'UNAUTHORIZED', error: 'Your session expired. Please sign in again.' });
      return;
    }
  }

  const enforceAuth =
    process.env.VISION_REQUIRE_AUTH === 'true' ||
    (process.env.NODE_ENV === 'production' && !isLoopbackRequest(req));

  if (enforceAuth) {
    res.status(401).json({
      code: 'UNAUTHORIZED',
      error: 'Sign in required for remote PC and automation endpoints.',
    });
    return;
  }

  next();
};

