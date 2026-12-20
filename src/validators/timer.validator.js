import { z } from 'zod';

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive('ID must be a positive integer')
});

export const createTimerSchema = z.object({
  device_id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1, 'Timer name is required').max(80),
  hours: z.coerce.number().int().min(0).max(168).default(0),
  minutes: z.coerce.number().int().min(0).max(59).default(0),
  seconds: z.coerce.number().int().min(0).max(59).default(0),
  action: z.union([
    z.literal(0),
    z.literal(1),
    z.literal('0'),
    z.literal('1'),
    z.enum(['on', 'off', 'ON', 'OFF']),
    z.boolean()
  ]).transform((val) => {
    if (val === 1 || val === '1' || val === true || String(val).toUpperCase() === 'ON') {
      return 1;
    }
    return 0;
  })
}).refine(
  (data) => data.hours * 3600 + data.minutes * 60 + data.seconds >= 1,
  { message: 'Timer duration must be at least 1 second', path: ['seconds'] }
).refine(
  (data) => data.hours * 3600 + data.minutes * 60 + data.seconds <= 168 * 3600,
  { message: 'Timer duration cannot exceed 7 days', path: ['hours'] }
);

