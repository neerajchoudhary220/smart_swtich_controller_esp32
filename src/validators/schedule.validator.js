import { z } from 'zod';
import { isValidTimezone } from '../utils/time.js';

const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

const actionSchema = z.union([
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
});

const baseScheduleSchema = z.object({
  device_id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1, 'Schedule name is required').max(80),
  type: z.enum(['once', 'daily', 'weekdays']),
  action: actionSchema,
  timezone: z.string().trim().refine(isValidTimezone, 'Invalid timezone').optional(),
  scheduled_date: z.string().trim().regex(dateRegex, 'Date must be YYYY-MM-DD').nullable().optional(),
  scheduled_time: z.string().trim().regex(timeRegex, 'Time must be HH:mm or HH:mm:ss'),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).max(7).nullable().optional(),
  enabled: z.boolean().optional().default(true)
});

function validateScheduleRules(data, ctx) {
  if (data.type === 'once' && !data.scheduled_date) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Date is required for a one-time schedule',
      path: ['scheduled_date']
    });
  }
  if (data.type === 'weekdays' && (!Array.isArray(data.weekdays) || data.weekdays.length === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Select at least one weekday',
      path: ['weekdays']
    });
  }
}

export const createScheduleSchema = baseScheduleSchema.superRefine(validateScheduleRules);
export const updateScheduleSchema = baseScheduleSchema.superRefine(validateScheduleRules);
export const toggleScheduleSchema = z.object({
  enabled: z.boolean().optional()
});

