import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { deviceIdParamSchema, switchCommandSchema } from '../validators/device.validator.js';

export function createDeviceRoutes({ deviceController, authMiddleware, csrfMiddleware, rateLimiters }) {
  const router = Router();

  router.use(authMiddleware.requireAuth);

  router.get('/', deviceController.list);
  router.get('/:deviceId', validate(deviceIdParamSchema, 'params'), deviceController.getById);
  router.post(
    '/:deviceId/switch',
    rateLimiters.commandLimiter,
    csrfMiddleware,
    validate(deviceIdParamSchema, 'params'),
    validate(switchCommandSchema, 'body'),
    deviceController.switchState
  );

  return router;
}

