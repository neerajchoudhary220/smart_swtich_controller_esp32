import { z } from 'zod';
import { SUPPORTED_GPIO_PIN } from '../config/index.js';

export const deviceIdParamSchema = z.object({
  deviceId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/, 'Invalid device ID format')
});

export const switchCommandSchema = z.object({
  state: z.union([
    z.literal(0),
    z.literal(1),
    z.boolean()
  ]).transform((val) => (val === true || val === 1 ? 1 : 0)),
  pin: z.literal(SUPPORTED_GPIO_PIN).optional().default(SUPPORTED_GPIO_PIN)
}).strict();

