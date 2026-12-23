import { Router } from 'express';
import { validate } from '../middleware/validate.middleware.js';
import { idParamSchema } from '../validators/timer.validator.js';
import {
  batteryUpdateSchema,
  batteryRuleSchema,
  toggleBatteryRuleSchema,
  updateBatterySettingsSchema
} from '../validators/battery.validator.js';

export function createBatteryRoutes({
  batteryController,
  batteryTokenMiddleware,
  authMiddleware,
  csrfMiddleware
}) {
  const router = Router();

  // MacroDroid mobile update endpoint (separate Bearer token auth, no CSRF/session cookie)
  router.post(
    '/update',
    batteryTokenMiddleware,
    validate(batteryUpdateSchema, 'body'),
    batteryController.updateBattery
  );

  // Dashboard endpoints (existing session auth + CSRF protection on mutations)
  router.use(authMiddleware.requireAuth);

  router.get('/devices', batteryController.listDevices);

  router.get('/rules', batteryController.listRules);
  router.post('/rules', csrfMiddleware, validate(batteryRuleSchema, 'body'), batteryController.createRule);
  router.put(
    '/rules/:id',
    csrfMiddleware,
    validate(idParamSchema, 'params'),
    validate(batteryRuleSchema, 'body'),
    batteryController.updateRule
  );
  router.patch(
    '/rules/:id/toggle',
    csrfMiddleware,
    validate(idParamSchema, 'params'),
    validate(toggleBatteryRuleSchema, 'body'),
    batteryController.toggleRule
  );
  router.delete('/rules/:id', csrfMiddleware, validate(idParamSchema, 'params'), batteryController.deleteRule);

  router.get('/settings', batteryController.getSettings);
  router.patch(
    '/settings',
    csrfMiddleware,
    validate(updateBatterySettingsSchema, 'body'),
    batteryController.updateSettings
  );

  return router;
}
