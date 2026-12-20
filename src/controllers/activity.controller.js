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
    },

    remove(req, res, next) {
      try {
        const result = activityService.deleteById(req.params.id);
        return sendSuccess(res, result);
      } catch (err) {
        return next(err);
      }
    },

    clear(req, res, next) {
      try {
        const { all, older_than_days, event_type, source, device_id } = req.query;
        const result = activityService.deleteLogs({
          all,
          olderThanDays: older_than_days,
          eventType: event_type || undefined,
          source: source || undefined,
          deviceId: device_id || undefined
        });
        return sendSuccess(res, result);
      } catch (err) {
        return next(err);
      }
    }
  };
}

