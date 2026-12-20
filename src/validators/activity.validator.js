import { z } from 'zod';

export const activityQuerySchema = z.object({
  event_type: z.string().trim().max(64).optional(),
  source: z.string().trim().max(32).optional(),
  device_id: z.string().trim().max(64).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

export const activityDeleteQuerySchema = z.object({
  all: z.enum(['true', 'false']).optional().transform((val) => val === 'true'),
  older_than_days: z.coerce.number().int().min(1).max(3650).optional(),
  event_type: z.string().trim().min(1).max(64).optional(),
  source: z.string().trim().min(1).max(32).optional(),
  device_id: z.string().trim().min(1).max(64).optional()
}).refine(
  (data) =>
    data.all === true ||
    data.older_than_days !== undefined ||
    Boolean(data.event_type) ||
    Boolean(data.source) ||
    Boolean(data.device_id),
  { message: 'Specify all=true, older_than_days, event_type, source, or device_id to delete logs.' }
);

