export function createScheduleRepository(db) {
  const findByIdStmt = db.prepare('SELECT * FROM schedules WHERE id = ?');
  const findAllStmt = db.prepare(`
    SELECT s.*,
      (
        SELECT se.status FROM schedule_executions se
        WHERE se.schedule_id = s.id
        ORDER BY se.id DESC LIMIT 1
      ) AS last_execution_status,
      (
        SELECT se.executed_at FROM schedule_executions se
        WHERE se.schedule_id = s.id
        ORDER BY se.id DESC LIMIT 1
      ) AS last_execution_at,
      (
        SELECT se.error_message FROM schedule_executions se
        WHERE se.schedule_id = s.id
        ORDER BY se.id DESC LIMIT 1
      ) AS last_execution_error
    FROM schedules s
    ORDER BY s.enabled DESC, s.next_run_at IS NULL ASC, s.next_run_at ASC, s.created_at DESC
  `);

  const findDueStmt = db.prepare(`
    SELECT * FROM schedules
    WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
    ORDER BY next_run_at ASC
  `);

  const findOverdueStmt = db.prepare(`
    SELECT * FROM schedules
    WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
    ORDER BY next_run_at ASC
  `);

  const insertStmt = db.prepare(`
    INSERT INTO schedules (
      device_id, name, type, action, timezone,
      scheduled_date, scheduled_time, weekdays, next_run_at, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const updateStmt = db.prepare(`
    UPDATE schedules
    SET name = ?,
        type = ?,
        action = ?,
        timezone = ?,
        scheduled_date = ?,
        scheduled_time = ?,
        weekdays = ?,
        next_run_at = ?,
        enabled = ?,
        updated_at = ?
    WHERE id = ?
  `);

  const updateToggleStmt = db.prepare(`
    UPDATE schedules
    SET enabled = ?, next_run_at = ?, updated_at = ?
    WHERE id = ?
  `);

  const advanceNextRunStmt = db.prepare(`
    UPDATE schedules
    SET next_run_at = ?, enabled = ?, updated_at = ?
    WHERE id = ?
  `);

  const deleteStmt = db.prepare('DELETE FROM schedules WHERE id = ?');

  const insertExecutionStmt = db.prepare(`
    INSERT OR IGNORE INTO schedule_executions (schedule_id, request_id, scheduled_for, status, error_message)
    VALUES (?, ?, ?, ?, ?)
  `);

  const updateExecutionStmt = db.prepare(`
    UPDATE schedule_executions
    SET status = ?, executed_at = ?, error_message = ?
    WHERE id = ?
  `);

  const findExecutingRowsStmt = db.prepare(`
    SELECT * FROM schedule_executions WHERE status = 'executing'
  `);

  const claimScheduleTxn = db.transaction((schedule, requestId, nextRunAt, keepEnabled, nowIso) => {
    const execInfo = insertExecutionStmt.run(
      schedule.id,
      requestId,
      schedule.next_run_at,
      'executing',
      null
    );
    if (execInfo.changes !== 1) {
      return null;
    }
    advanceNextRunStmt.run(nextRunAt, keepEnabled ? 1 : 0, nowIso, schedule.id);
    return execInfo.lastInsertRowid;
  });

  const markMissedTxn = db.transaction((schedule, nextRunAt, keepEnabled, errorMessage, nowIso) => {
    const execInfo = insertExecutionStmt.run(
      schedule.id,
      null,
      schedule.next_run_at,
      'failed',
      errorMessage
    );
    advanceNextRunStmt.run(nextRunAt, keepEnabled ? 1 : 0, nowIso, schedule.id);
    return execInfo.changes === 1;
  });

  function formatSchedule(row) {
    if (!row) {
      return null;
    }
    let weekdays = null;
    if (row.weekdays) {
      try {
        weekdays = JSON.parse(row.weekdays);
      } catch {
        weekdays = null;
      }
    }
    return {
      ...row,
      action: Number(row.action),
      enabled: Boolean(row.enabled),
      weekdays
    };
  }

  return {
    findById(id) {
      return formatSchedule(findByIdStmt.get(id));
    },

    findAll() {
      return findAllStmt.all().map(formatSchedule);
    },

    findDue(nowIso) {
      return findDueStmt.all(nowIso).map(formatSchedule);
    },

    findOverdue(nowIso) {
      return findOverdueStmt.all(nowIso).map(formatSchedule);
    },

    create({
      deviceId,
      name,
      type,
      action,
      timezone,
      scheduledDate,
      scheduledTime,
      weekdays,
      nextRunAt,
      enabled,
      nowIso
    }) {
      const info = insertStmt.run(
        deviceId,
        name,
        type,
        action ? 1 : 0,
        timezone,
        scheduledDate || null,
        scheduledTime,
        weekdays ? JSON.stringify(weekdays) : null,
        nextRunAt || null,
        enabled ? 1 : 0,
        nowIso,
        nowIso
      );
      return formatSchedule(findByIdStmt.get(info.lastInsertRowid));
    },

    update(id, fields, nowIso) {
      updateStmt.run(
        fields.name,
        fields.type,
        fields.action ? 1 : 0,
        fields.timezone,
        fields.scheduledDate || null,
        fields.scheduledTime,
        fields.weekdays ? JSON.stringify(fields.weekdays) : null,
        fields.nextRunAt || null,
        fields.enabled ? 1 : 0,
        nowIso,
        id
      );
      return formatSchedule(findByIdStmt.get(id));
    },

    toggle(id, enabled, nextRunAt, nowIso) {
      updateToggleStmt.run(enabled ? 1 : 0, nextRunAt || null, nowIso, id);
      return formatSchedule(findByIdStmt.get(id));
    },

    delete(id) {
      return deleteStmt.run(id).changes > 0;
    },

    claimDueExecution(schedule, requestId, nextRunAt, keepEnabled, nowIso) {
      return claimScheduleTxn(schedule, requestId, nextRunAt, keepEnabled, nowIso);
    },

    markMissedExecution(schedule, nextRunAt, keepEnabled, errorMessage, nowIso) {
      return markMissedTxn(schedule, nextRunAt, keepEnabled, errorMessage, nowIso);
    },

    updateExecution(executionId, status, executedAtIso, errorMessage = null) {
      updateExecutionStmt.run(status, executedAtIso, errorMessage, executionId);
    },

    findExecutingRows() {
      return findExecutingRowsStmt.all();
    }
  };
}

