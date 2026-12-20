import { constantTimeEqual } from '../utils/crypto.js';
import { ForbiddenError } from '../utils/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireCsrf(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const sessionCsrf = req.session?.csrfToken;
  const headerCsrf = req.get('X-CSRF-Token');

  if (!sessionCsrf || !headerCsrf || !constantTimeEqual(headerCsrf, sessionCsrf)) {
    return next(new ForbiddenError('Invalid or missing CSRF token', 'CSRF_INVALID'));
  }

  return next();
}

