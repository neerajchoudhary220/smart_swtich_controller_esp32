import { sendSuccess } from '../utils/response.js';

export function createDeviceController({ deviceService }) {
  return {
    list(_req, res) {
      const devices = deviceService.listDevices();
      return sendSuccess(res, devices);
    },

    getById(req, res, next) {
      try {
        const device = deviceService.getDevice(req.params.deviceId);
        return sendSuccess(res, device);
      } catch (err) {
        return next(err);
      }
    },

    async switchState(req, res, next) {
      try {
        const { deviceId } = req.params;
        const { state } = req.body;
        const result = await deviceService.requestSwitchState(deviceId, state, {
          source: 'Manual'
        });
        return sendSuccess(res, result);
      } catch (err) {
        return next(err);
      }
    }
  };
}

