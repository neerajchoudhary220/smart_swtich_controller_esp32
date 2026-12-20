import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { createTimerSchema, idParamSchema } from '../validators/timer.validator.js';

export function createTimerRoutes({ timerController, authMiddleware, csrfMiddleware }) {
  const router = Router();

  router.use(authMiddleware.requireAuth);

  router.get('/', timerController.list);
  router.post('/', csrfMiddleware, validate(createTimerSchema, 'body'), timerController.create);
  router.delete('/:id', csrfMiddleware, validate(idParamSchema, 'params'), timerController.cancel);

  return router;
}

