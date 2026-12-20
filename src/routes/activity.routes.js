import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { activityQuerySchema } from '../validators/activity.validator.js';

export function createActivityRoutes({ activityController, authMiddleware }) {
  const router = Router();

  router.use(authMiddleware.requireAuth);
  router.get('/', validate(activityQuerySchema, 'query'), activityController.list);

  return router;
}

