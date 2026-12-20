import { nowUtcIso } from "../utils/time.js";
import { redactSensitive } from "../utils/logger.js";
import { NotFoundError } from "../utils/errors.js";

export function createActivityService({
  activityRepository,
  onActivityCreated = () => {},
  onActivityDeleted = () => {},
}) {
  return {
    record({
      deviceId = null,
      eventType,
      message,
      source = "System",
      requestId = null,
      metadata = null,
    }) {
      const safeMetadata = metadata ? redactSensitive(metadata) : null;
      const entry = activityRepository.create({
        deviceId,
        eventType,
        message,
        source,
        requestId,
        metadata: safeMetadata,
        nowIso: nowUtcIso(),
      });
      onActivityCreated(entry);
      return entry;
    },

    list(filters) {
      return activityRepository.query(filters);
    },

    deleteById(id) {
      const deleted = activityRepository.deleteById(id);
      if (!deleted) {
        throw new NotFoundError(
          "Activity log entry not found",
          "ACTIVITY_NOT_FOUND",
        );
      }
      onActivityDeleted({ deleted_id: id, deleted_count: 1 });
      return { deleted_id: id, deleted_count: 1 };
    },

    deleteLogs({
      all = false,
      olderThanDays,
      eventType,
      source,
      deviceId,
    } = {}) {
      let olderThanIso;
      if (olderThanDays !== undefined) {
        olderThanIso = new Date(
          Date.now() - olderThanDays * 24 * 60 * 60 * 1000,
        ).toISOString();
      }
      const deletedCount = activityRepository.deleteBulk({
        all,
        olderThanIso,
        eventType,
        source,
        deviceId,
      });
      onActivityDeleted({
        deleted_count: deletedCount,
        cleared_all: Boolean(all),
      });
      return { deleted_count: deletedCount };
    },
  };
}
