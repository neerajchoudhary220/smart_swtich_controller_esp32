import { sendSuccess } from '../utils/response.js';

export function createActivityController({ activityService }) {
  return {
    list(req, res) {
      const { event_type, source, device_id, search, page, limit } = req.query;
      const result = activityService.list({
        eventType: event_type || undefined,
        source: source || undefined,
        deviceId: device_id || undefined,
        search: search || undefined,
        page,
        limit
      });
      return sendSuccess(res, result.items, 200, { pagination: result.pagination });
    }
  };
}

