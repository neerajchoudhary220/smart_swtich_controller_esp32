import { sendSuccess } from '../utils/response.js';

export function createAuthController({ config, authService }) {
  function getCookieOptions(req) {
    const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProduction && isHttps,
      path: '/',
      maxAge: config.session.ttlMs
    };
  }

  return {
    async login(req, res, next) {
      try {
        const { username, password } = req.body;
        const result = await authService.login({
          username,
          password,
          userAgent: req.get('user-agent') || null,
          ipAddress: req.ip || null
        });

        res.cookie(config.session.cookieName, result.sessionToken, getCookieOptions(req));

        return sendSuccess(res, {
          user: result.user,
          csrf_token: result.csrfToken,
          expires_at: result.expiresAt
        });
      } catch (err) {
        return next(err);
      }
    },

    logout(req, res) {
      const rawToken = req.cookies?.[config.session.cookieName];
      if (rawToken) {
        authService.logout(rawToken);
      }
      res.clearCookie(config.session.cookieName, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/'
      });
      return sendSuccess(res, { logged_out: true });
    },

    me(req, res) {
      return sendSuccess(res, {
        user: {
          id: req.session.userId,
          username: req.session.username
        },
        csrf_token: req.session.csrfToken,
        expires_at: req.session.expiresAt
      });
    }
  };
}

