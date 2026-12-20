import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { idParamSchema } from '../validators/timer.validator.js';
import {
  createScheduleSchema,
  updateScheduleSchema,
  toggleScheduleSchema
} from '../validators/schedule.validator.js';

export function createScheduleRoutes({ scheduleController, authMiddleware, csrfMiddleware }) {
  const router = Router();

  router.use(authMiddleware.requireAuth);

  router.get('/', scheduleController.list);
  router.post('/', csrfMiddleware, validate(createScheduleSchema, 'body'), scheduleController.create);
  router.put(
    '/:id',
    csrfMiddleware,
    validate(idParamSchema, 'params'),
    validate(updateScheduleSchema, 'body'),
    scheduleController.update
  );
  router.patch(
    '/:id/toggle',
    csrfMiddleware,
    validate(idParamSchema, 'params'),
    validate(toggleScheduleSchema, 'body'),
    scheduleController.toggle
  );
  router.delete('/:id', csrfMiddleware, validate(idParamSchema, 'params'), scheduleController.remove);

  return router;
}

