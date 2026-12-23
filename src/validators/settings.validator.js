import { z } from 'zod';

export const cleanupRequestSchema = z.object({
  finished_timers: z.boolean().optional().default(false),
  all_timers: z.boolean().optional().default(false),
  schedule_executions: z.boolean().optional().default(false),
  inactive_schedules: z.boolean().optional().default(false),
  all_schedules: z.boolean().optional().default(false),
  mobile_batteries: z.boolean().optional().default(false),
  disabled_battery_rules: z.boolean().optional().default(false),
  all_battery_rules: z.boolean().optional().default(false),
  activity_logs: z.boolean().optional().default(false),
  expired_sessions: z.boolean().optional().default(false),
  old_esp_devices: z.boolean().optional().default(false)
}).refine(
  (data) => Object.values(data).some((val) => val === true),
  { message: 'Select at least one data category to clear.' }
);

