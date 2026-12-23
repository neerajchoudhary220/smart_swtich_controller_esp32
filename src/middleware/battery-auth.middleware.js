import { constantTimeEqual } from '../utils/crypto.js';
import { UnauthorizedError } from '../utils/errors.js';

export function createBatteryTokenMiddleware(config) {
  return function requireBatteryToken(req, _res, next) {
    const authHeader = req.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return next(new UnauthorizedError('Missing or invalid Authorization Bearer token', 'BATTERY_AUTH_FAILED'));
    }

    const suppliedToken = authHeader.slice(7).trim();
    if (!suppliedToken || !constantTimeEqual(suppliedToken, config.battery.token)) {
      return next(new UnauthorizedError('Invalid mobile battery token', 'BATTERY_AUTH_FAILED'));
    }

    return next();
  };
}

