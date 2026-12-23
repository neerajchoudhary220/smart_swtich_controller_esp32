import { z } from 'zod';

const operatorSchema = z.enum(['>', '>=', '<', '<=', '==']);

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

export const batteryUpdateSchema = z.object({
  device_id: z.string().trim().min(1, 'device_id is required').max(64).regex(/^[A-Za-z0-9._-]+$/, 'Invalid device_id format'),
  device_name: z.string().trim().min(1).max(120).optional(),
  battery_level: z.coerce.number().int().min(0, 'battery_level must be >= 0').max(100, 'battery_level must be <= 100'),
  is_charging: z.union([z.boolean(), z.literal(0), z.literal(1), z.enum(['true', 'false', '0', '1'])]).transform(
    (val) => val === true || val === 1 || val === 'true' || val === '1'
  )
});

export const batteryRuleSchema = z.object({
  name: z.string().trim().min(1, 'Rule name is required').max(80),
  mobile_device_id: z.string().trim().min(1, 'Mobile device ID is required').max(64).regex(/^[A-Za-z0-9._-]+$/, 'Invalid mobile device ID'),
  target_device_id: z.string().trim().min(1, 'Target ESP32 device ID is required').max(64),
  comparison_operator: operatorSchema,
  battery_threshold: z.coerce.number().int().min(0, 'Threshold must be between 0 and 100').max(100, 'Threshold must be between 0 and 100'),
  action: actionSchema,
  enabled: z.boolean().optional().default(true)
});

export const toggleBatteryRuleSchema = z.object({
  enabled: z.boolean().optional()
});

export const updateBatterySettingsSchema = z.object({
  enabled: z.boolean().optional(),
  stale_timeout_seconds: z.coerce.number().int().min(1).max(86400).optional()
});

export const simulatorControlSchema = z.object({
  active: z.boolean().optional(),
  mode: z.enum(['preview', 'hardware']).optional(),
  confirm_hardware_mode: z.boolean().optional(),
  mobile_device_id: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/).optional(),
  battery_level: z.coerce.number().int().min(0).max(100).optional(),
  is_charging: z.boolean().optional(),
  direction: z.enum(['charge', 'discharge']).optional(),
  interval_ms: z.coerce.number().int().min(200).max(60000).optional(),
  auto_run: z.boolean().optional()
});

