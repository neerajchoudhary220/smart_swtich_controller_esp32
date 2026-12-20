import { z } from 'zod';
import { SUPPORTED_GPIO_PIN } from '../config/index.js';

export const esp32RegisterSchema = z.object({
  type: z.literal('register'),
  role: z.literal('device'),
  device_id: z.string().trim().min(1).max(64),
  device_name: z.string().trim().min(1).max(120).optional(),
  token: z.string().min(1).max(256),
  state: z.union([z.literal(0), z.literal(1)]).optional().default(0),
  pin: z.literal(SUPPORTED_GPIO_PIN).optional().default(SUPPORTED_GPIO_PIN),
  ip: z.string().trim().max(64).optional(),
  ssid: z.string().trim().max(64).optional(),
  rssi: z.number().finite().min(-150).max(50).optional(),
  firmware: z.string().trim().max(64).optional()
});

export const esp32HeartbeatSchema = z.object({
  type: z.literal('heartbeat'),
  device_id: z.string().trim().min(1).max(64).optional(),
  state: z.union([z.literal(0), z.literal(1)]).optional(),
  rssi: z.number().finite().min(-150).max(50).optional(),
  uptime: z.number().finite().min(0).optional(),
  ssid: z.string().trim().max(64).optional(),
  ip: z.string().trim().max(64).optional()
});

export const esp32StateChangedSchema = z.object({
  type: z.literal('state_changed'),
  device_id: z.string().trim().min(1).max(64).optional(),
  request_id: z.string().trim().min(1).max(128).optional(),
  pin: z.literal(SUPPORTED_GPIO_PIN).optional().default(SUPPORTED_GPIO_PIN),
  state: z.union([z.literal(0), z.literal(1)])
});

export const browserWsMessageSchema = z.object({
  type: z.enum(['request_snapshot', 'ping'])
});

