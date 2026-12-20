import { sendSuccess } from '../utils/response.js';

export function createTimerController({ schedulerService }) {
  return {
    list(_req, res) {
      const timers = schedulerService.listTimers();
      return sendSuccess(res, timers);
    },

    create(req, res, next) {
      try {
        const timer = schedulerService.createTimer(req.body);
        return sendSuccess(res, timer, 201);
      } catch (err) {
        return next(err);
      }
    },

    cancel(req, res, next) {
      try {
        const timer = schedulerService.cancelTimer(req.params.id);
        return sendSuccess(res, timer);
      } catch (err) {
        return next(err);
      }
    }
  };
}

