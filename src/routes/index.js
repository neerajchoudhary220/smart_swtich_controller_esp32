import { Router } from 'express';
import { sendSuccess } from '../utils/response.js';
import { nowUtcIso } from '../utils/time.js';
import { createAuthRoutes } from './auth.routes.js';
import { createDeviceRoutes } from './device.routes.js';
import { createTimerRoutes } from './timer.routes.js';
import { createScheduleRoutes } from './schedule.routes.js';
import { createActivityRoutes } from './activity.routes.js';
import { createSettingsRoutes } from './settings.routes.js';
import { createBatteryRoutes } from './battery.routes.js';

export function createApiRouter(deps) {
  const router = Router();

  router.get('/health', (_req, res) => {
    return sendSuccess(res, {
      status: 'ok',
      uptime_seconds: Math.floor(process.uptime()),
      server_time: nowUtcIso()
    });
  });

  router.use('/auth', createAuthRoutes(deps));
  router.use('/devices', createDeviceRoutes(deps));
  router.use('/timers', createTimerRoutes(deps));
  router.use('/schedules', createScheduleRoutes(deps));
  router.use('/activity-logs', createActivityRoutes(deps));
  router.use('/settings', createSettingsRoutes(deps));
  router.use('/battery', createBatteryRoutes(deps));

  return router;
}

