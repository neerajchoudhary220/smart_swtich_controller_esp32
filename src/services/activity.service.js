import { nowUtcIso } from '../utils/time.js';
import { redactSensitive } from '../utils/logger.js';

export function createActivityService({ activityRepository, onActivityCreated = () => {} }) {
  return {
    record({ deviceId = null, eventType, message, source = 'System', requestId = null, metadata = null }) {
      const safeMetadata = metadata ? redactSensitive(metadata) : null;
      const entry = activityRepository.create({
        deviceId,
        eventType,
        message,
        source,
        requestId,
        metadata: safeMetadata,
        nowIso: nowUtcIso()
      });
      onActivityCreated(entry);
      return entry;
    },

    list(filters) {
      return activityRepository.query(filters);
    }
  };
}

