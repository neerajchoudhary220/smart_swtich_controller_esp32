import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { loginSchema } from '../validators/auth.validator.js';

export function createAuthRoutes({ authController, authMiddleware, rateLimiters, csrfMiddleware }) {
  const router = Router();

  router.post('/login', rateLimiters.loginLimiter, validate(loginSchema), authController.login);
  router.post('/logout', authMiddleware.requireAuth, csrfMiddleware, authController.logout);
  router.get('/me', authMiddleware.requireAuth, authController.me);

  return router;
}

