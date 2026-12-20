import { sendSuccess } from '../utils/response.js';

export function createScheduleController({ schedulerService }) {
  return {
    list(_req, res) {
      const schedules = schedulerService.listSchedules();
      return sendSuccess(res, schedules);
    },

    create(req, res, next) {
      try {
        const schedule = schedulerService.createSchedule(req.body);
        return sendSuccess(res, schedule, 201);
      } catch (err) {
        return next(err);
      }
    },

    update(req, res, next) {
      try {
        const schedule = schedulerService.updateSchedule(req.params.id, req.body);
        return sendSuccess(res, schedule);
      } catch (err) {
        return next(err);
      }
    },

    toggle(req, res, next) {
      try {
        const schedule = schedulerService.toggleSchedule(req.params.id, req.body?.enabled);
        return sendSuccess(res, schedule);
      } catch (err) {
        return next(err);
      }
    },

    remove(req, res, next) {
      try {
        const deleted = schedulerService.deleteSchedule(req.params.id);
        return sendSuccess(res, { deleted_id: deleted.id });
      } catch (err) {
        return next(err);
      }
    }
  };
}

