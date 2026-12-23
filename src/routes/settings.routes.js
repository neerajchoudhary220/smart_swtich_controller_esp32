import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { cleanupRequestSchema } from '../validators/settings.validator.js';

export function createSettingsRoutes({ settingsController, authMiddleware, csrfMiddleware }) {
  const router = Router();

  router.use(authMiddleware.requireAuth);
  router.get('/', settingsController.get);
  router.get('/storage', settingsController.getStorage);
  router.post(
    '/cleanup',
    csrfMiddleware,
    validate(cleanupRequestSchema, 'body'),
    settingsController.cleanup
  );

  return router;
}
