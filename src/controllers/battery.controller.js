import { sendSuccess } from '../utils/response.js';

export function createBatteryController({ batteryService }) {
  return {
    async updateBattery(req, res, next) {
      try {
        const device = await batteryService.ingestBatteryUpdate(req.body);
        return sendSuccess(res, device);
      } catch (err) {
        return next(err);
      }
    },

    listDevices(_req, res) {
      return sendSuccess(res, batteryService.listDevices());
    },

    listRules(_req, res) {
      return sendSuccess(res, batteryService.listRules());
    },

    createRule(req, res, next) {
      try {
        const rule = batteryService.createRule(req.body);
        return sendSuccess(res, rule, 201);
      } catch (err) {
        return next(err);
      }
    },

    updateRule(req, res, next) {
      try {
        const rule = batteryService.updateRule(req.params.id, req.body);
        return sendSuccess(res, rule);
      } catch (err) {
        return next(err);
      }
    },

    toggleRule(req, res, next) {
      try {
        const rule = batteryService.toggleRule(req.params.id, req.body?.enabled);
        return sendSuccess(res, rule);
      } catch (err) {
        return next(err);
      }
    },

    deleteRule(req, res, next) {
      try {
        const result = batteryService.deleteRule(req.params.id);
        return sendSuccess(res, result);
      } catch (err) {
        return next(err);
      }
    },

    getSettings(_req, res) {
      return sendSuccess(res, batteryService.getSettings());
    },

    updateSettings(req, res, next) {
      try {
        const settings = batteryService.updateSettings(req.body);
        return sendSuccess(res, settings);
      } catch (err) {
        return next(err);
      }
    },

    getSimulator(_req, res) {
      return sendSuccess(res, batteryService.getSimulatorState());
    },

    async startSimulator(req, res, next) {
      try {
        const sim = await batteryService.startSimulator(req.body || {});
        return sendSuccess(res, sim);
      } catch (err) {
        return next(err);
      }
    },

    stopSimulator(_req, res) {
      return sendSuccess(res, batteryService.stopSimulator());
    },

    pauseSimulator(_req, res) {
      return sendSuccess(res, batteryService.pauseSimulator());
    },

    resetSimulator(_req, res) {
      return sendSuccess(res, batteryService.resetSimulator());
    },

    async patchSimulator(req, res, next) {
      try {
        const sim = await batteryService.patchSimulator(req.body || {});
        return sendSuccess(res, sim);
      } catch (err) {
        return next(err);
      }
    }
  };
}

