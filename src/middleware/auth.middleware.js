import { UnauthorizedError } from '../utils/errors.js';

export function createAuthMiddleware({ config, authService }) {
  function requireAuth(req, _res, next) {
    const rawToken = req.cookies?.[config.session.cookieName];
    const session = rawToken ? authService.validateSession(rawToken) : null;
    if (!session) {
      return next(new UnauthorizedError('Authentication required', 'UNAUTHORIZED'));
    }
    req.session = session;
    req.sessionToken = rawToken;
    return next();
  }

  function requirePageAuth(req, res, next) {
    const rawToken = req.cookies?.[config.session.cookieName];
    const session = rawToken ? authService.validateSession(rawToken) : null;
    if (!session) {
      return res.redirect('/login.html');
    }
    req.session = session;
    return next();
  }

  return {
    requireAuth,
    requirePageAuth
  };
}

