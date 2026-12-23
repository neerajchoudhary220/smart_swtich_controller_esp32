import dotenv from 'dotenv';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';

dotenv.config({ override: false });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),

  APP_NAME: z.string().min(1).max(100).default('IoT Smart Switch'),
  APP_TIMEZONE: z.string().min(1).default('Asia/Kolkata'),

  DEVICE_ID: z.string().min(1).max(64).default('ESP32-001'),
  DEVICE_NAME: z.string().min(1).max(120).default('IoT Smart Switch Controller'),
  DEVICE_TOKEN: z.string().min(1).default('change-this-device-token'),

  MOBILE_BATTERY_TOKEN: z.string().min(1).default('replace-with-secure-token'),
  BATTERY_STALE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(86400000).default(300000),
  BATTERY_SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(1000),

  HEARTBEAT_TIMEOUT_MS: z.coerce.number().int().min(3000).max(120000).default(15000),
  COMMAND_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),

  DATABASE_PATH: z.string().min(1).default('./storage/iot.sqlite'),

  SESSION_SECRET: z.string().optional(),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),

  ADMIN_USERNAME: z.string().min(3).max(64).optional(),
  ADMIN_PASSWORD: z.string().optional(),

  ALLOWED_ORIGINS: z.string().optional()
});

const SUPPORTED_GPIO_PIN = 21;

export function loadConfig(overrides = {}) {
  const raw = { ...process.env, ...overrides };
  const parsed = envSchema.safeParse(raw);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const env = parsed.data;
  const isProd = env.NODE_ENV === 'production';

  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret || sessionSecret === 'replace-with-secure-secret') {
    if (isProd) {
      throw new Error('SESSION_SECRET must be set to a secure random value in production.');
    }
    // Generate ephemeral secret for dev/test if not supplied
    sessionSecret = crypto.randomBytes(32).toString('hex');
  }

  if (isProd && env.DEVICE_TOKEN === 'change-this-device-token') {
    throw new Error('DEVICE_TOKEN must be changed from the default value in production.');
  }

  if (isProd && env.MOBILE_BATTERY_TOKEN === 'replace-with-secure-token') {
    throw new Error('MOBILE_BATTERY_TOKEN must be changed from the default value in production.');
  }

  const allowedOrigins = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    isProduction: isProd,
    isTest: env.NODE_ENV === 'test',
    host: env.HOST,
    port: env.PORT,
    appName: env.APP_NAME,
    timezone: env.APP_TIMEZONE,
    device: Object.freeze({
      id: env.DEVICE_ID,
      name: env.DEVICE_NAME,
      token: env.DEVICE_TOKEN,
      gpioPin: SUPPORTED_GPIO_PIN
    }),
    battery: Object.freeze({
      token: env.MOBILE_BATTERY_TOKEN,
      staleTimeoutMs: env.BATTERY_STALE_TIMEOUT_MS,
      simulatorIntervalMs: env.BATTERY_SIMULATOR_INTERVAL_MS
    }),
    heartbeatTimeoutMs: env.HEARTBEAT_TIMEOUT_MS,
    heartbeatCheckIntervalMs: 1000,
    schedulerIntervalMs: 1000,
    commandTimeoutMs: env.COMMAND_TIMEOUT_MS,
    databasePath: path.resolve(env.DATABASE_PATH),
    session: Object.freeze({
      secret: sessionSecret,
      cookieName: 'iot_session',
      ttlMs: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
      ttlHours: env.SESSION_TTL_HOURS
    }),
    admin: Object.freeze({
      username: env.ADMIN_USERNAME || 'admin',
      password: env.ADMIN_PASSWORD || ''
    }),
    allowedOrigins,
    ws: Object.freeze({
      path: '/ws',
      maxPayloadBytes: 16 * 1024,
      registerTimeoutMs: 10000
    })
  });
}

export { SUPPORTED_GPIO_PIN };
