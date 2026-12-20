import { Router } from 'express';

export function createSettingsRoutes({ settingsController, authMiddleware }) {
  const router = Router();

  router.use(authMiddleware.requireAuth);
  router.get('/', settingsController.get);

  return router;
}

