import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

import { loadConfig } from './config/index.js';
import { initializeDatabase } from './database/db.js';
import { createLogger } from './utils/logger.js';

import { createUserRepository } from './repositories/user.repository.js';
import { createSessionRepository } from './repositories/session.repository.js';
import { createDeviceRepository } from './repositories/device.repository.js';
import { createTimerRepository } from './repositories/timer.repository.js';
import { createScheduleRepository } from './repositories/schedule.repository.js';
import { createActivityRepository } from './repositories/activity.repository.js';
import { createBatteryRepository } from './repositories/battery.repository.js';

import { createActivityService } from './services/activity.service.js';
import { createAuthService } from './services/auth.service.js';
import { createDeviceService } from './services/device.service.js';
import { createBatteryService } from './services/battery.service.js';
import { createWebSocketService } from './services/websocket.service.js';
import { createHeartbeatService } from './services/heartbeat.service.js';
import { createSchedulerService } from './services/scheduler.service.js';
import { createMaintenanceService } from './services/maintenance.service.js';

import { createAuthMiddleware } from './middleware/auth.middleware.js';
import { createBatteryTokenMiddleware } from './middleware/battery-auth.middleware.js';
import { requireCsrf } from './middleware/csrf.middleware.js';
import { createRateLimiters } from './middleware/rate-limit.middleware.js';
import { notFoundHandler, createErrorHandler } from './middleware/error.middleware.js';

import { createAuthController } from './controllers/auth.controller.js';
import { createDeviceController } from './controllers/device.controller.js';
import { createTimerController } from './controllers/timer.controller.js';
import { createScheduleController } from './controllers/schedule.controller.js';
import { createActivityController } from './controllers/activity.controller.js';
import { createSettingsController } from './controllers/settings.controller.js';
import { createBatteryController } from './controllers/battery.controller.js';

import { createApiRouter } from './routes/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const LUCIDE_DIST_DIR = path.join(ROOT_DIR, 'node_modules', 'lucide', 'dist', 'umd');

export function createApplication(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const logger = createLogger(config.nodeEnv);
  const db = initializeDatabase(config.databasePath, logger);

  // Repositories
  const userRepository = createUserRepository(db);
  const sessionRepository = createSessionRepository(db);
  const deviceRepository = createDeviceRepository(db);
  const timerRepository = createTimerRepository(db);
  const scheduleRepository = createScheduleRepository(db);
  const activityRepository = createActivityRepository(db);
  const batteryRepository = createBatteryRepository(db);

  // Broadcast bridge (bound once wsService is constructed)
  let broadcastFn = () => {};
  const broadcast = (type, payload) => broadcastFn(type, payload);

  // Services
  const activityService = createActivityService({
    activityRepository,
    onActivityCreated: (entry) => broadcast('activity_created', { activity: entry }),
    onActivityDeleted: (payload) => broadcast('activity_deleted', payload)
  });

  const authService = createAuthService({
    config,
    userRepository,
    sessionRepository,
    activityService,
    logger
  });

  const deviceService = createDeviceService({
    config,
    deviceRepository,
    activityService,
    logger
  });
  deviceService.setBroadcaster(broadcast);
  deviceService.seedDefaultDevice();

  const batteryService = createBatteryService({
    config,
    batteryRepository,
    deviceService,
    logger,
    broadcast
  });

  const wsService = createWebSocketService({
    config,
    authService,
    deviceService,
    batteryService,
    activityService,
    logger
  });
  broadcastFn = wsService.broadcastToBrowsers;

  const heartbeatService = createHeartbeatService({
    config,
    deviceService,
    logger
  });

  const schedulerService = createSchedulerService({
    config,
    timerRepository,
    scheduleRepository,
    deviceService,
    activityService,
    logger,
    broadcast
  });

  const maintenanceService = createMaintenanceService({
    db,
    config,
    deviceService,
    batteryService,
    broadcast
  });

  // Express app
  const app = express();
  app.disable('x-powered-by');
  if (config.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.isProduction ? [] : null
        }
      },
      crossOriginEmbedderPolicy: false
    })
  );

  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(cookieParser());

  // Middleware & Controllers
  const authMiddleware = createAuthMiddleware({ config, authService });
  const batteryTokenMiddleware = createBatteryTokenMiddleware(config);
  const rateLimiters = createRateLimiters(config);

  const authController = createAuthController({ config, authService });
  const deviceController = createDeviceController({ deviceService });
  const timerController = createTimerController({ schedulerService });
  const scheduleController = createScheduleController({ schedulerService });
  const activityController = createActivityController({ activityService });
  const settingsController = createSettingsController({ config, wsService, maintenanceService });
  const batteryController = createBatteryController({ batteryService });

  // API routes
  app.use('/api', rateLimiters.apiLimiter);
  app.use(
    '/api',
    createApiRouter({
      authController,
      deviceController,
      timerController,
      scheduleController,
      activityController,
      settingsController,
      batteryController,
      authMiddleware,
      batteryTokenMiddleware,
      csrfMiddleware: requireCsrf,
      rateLimiters
    })
  );

  // Serve Lucide UMD bundle locally (zero CDN dependency, no build step)
  app.use(
    '/vendor/lucide',
    express.static(LUCIDE_DIST_DIR, {
      maxAge: config.isProduction ? '7d' : 0,
      index: false
    })
  );

  // Protect main dashboard HTML route so unauthenticated visitors go straight to login
  app.get(['/', '/index.html'], authMiddleware.requirePageAuth, (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  app.get('/login.html', (req, res) => {
    const rawToken = req.cookies?.[config.session.cookieName];
    if (rawToken && authService.validateSession(rawToken)) {
      return res.redirect('/');
    }
    return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
  });

  // Static frontend assets
  app.use(
    express.static(PUBLIC_DIR, {
      index: false,
      maxAge: config.isProduction ? '1d' : 0
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  const server = http.createServer(app);
  wsService.attach(server);

  // Background session cleanup (every 15 minutes)
  let sessionCleanupTimer = null;

  async function start() {
    await authService.ensureDefaultAdmin();
    batteryService.initialize();
    heartbeatService.start();
    schedulerService.start();

    sessionCleanupTimer = setInterval(() => {
      try {
        authService.cleanupExpiredSessions();
      } catch (err) {
        logger.debug('Session cleanup error', { error: err.message });
      }
    }, 15 * 60 * 1000);
    sessionCleanupTimer.unref?.();

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : config.port;
    logger.info(`${config.appName} listening on http://${config.host}:${port}`);
    logger.info(`WebSocket endpoint ready at ws://${config.host}:${port}${config.ws.path}`);
    return { port, host: config.host };
  }

  async function stop() {
    if (sessionCleanupTimer) {
      clearInterval(sessionCleanupTimer);
      sessionCleanupTimer = null;
    }
    schedulerService.stop();
    heartbeatService.stop();
    batteryService.shutdown();
    deviceService.shutdown();
    wsService.close();

    await new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });

    db.close();
  }

  return {
    app,
    server,
    db,
    config,
    logger,
    services: {
      authService,
      deviceService,
      wsService,
      heartbeatService,
      schedulerService,
      activityService,
      batteryService
    },
    start,
    stop
  };
}

