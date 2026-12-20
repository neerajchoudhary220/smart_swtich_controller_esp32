import { z } from 'zod';

export const activityQuerySchema = z.object({
  event_type: z.string().trim().max(64).optional(),
  source: z.string().trim().max(32).optional(),
  device_id: z.string().trim().max(64).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

