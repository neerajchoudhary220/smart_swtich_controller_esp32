export function createTimerRepository(db) {
  const findByIdStmt = db.prepare('SELECT * FROM timers WHERE id = ?');
  const findAllStmt = db.prepare(`
    SELECT * FROM timers
    ORDER BY
      CASE status
        WHEN 'executing' THEN 0
        WHEN 'pending' THEN 1
        ELSE 2
      END,
      CASE WHEN status IN ('pending', 'executing') THEN execute_at ELSE '' END ASC,
      created_at DESC
    LIMIT ? OFFSET ?
  `);

  const findByStatusStmt = db.prepare(`
    SELECT * FROM timers WHERE status = ? ORDER BY execute_at ASC
  `);

  const findDueStmt = db.prepare(`
    SELECT * FROM timers
    WHERE status = 'pending' AND execute_at <= ?
    ORDER BY execute_at ASC
  `);

  const findOverduePendingStmt = db.prepare(`
    SELECT * FROM timers
    WHERE status = 'pending' AND execute_at <= ?
    ORDER BY execute_at ASC
  `);

  const findExecutingStmt = db.prepare(`
    SELECT * FROM timers WHERE status = 'executing'
  `);

  const insertStmt = db.prepare(`
    INSERT INTO timers (device_id, name, action, execute_at, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?)
  `);

  const claimForExecutionStmt = db.prepare(`
    UPDATE timers
    SET status = 'executing', request_id = ?, updated_at = ?
    WHERE id = ? AND status = 'pending'
  `);

  const markExecutedStmt = db.prepare(`
    UPDATE timers
    SET status = 'executed', executed_at = ?, error_message = NULL, updated_at = ?
    WHERE id = ?
  `);

  const markFailedStmt = db.prepare(`
    UPDATE timers
    SET status = 'failed', error_message = ?, updated_at = ?
    WHERE id = ?
  `);

  const cancelPendingStmt = db.prepare(`
    UPDATE timers
    SET status = 'cancelled', updated_at = ?
    WHERE id = ? AND status = 'pending'
  `);

  const countAllStmt = db.prepare('SELECT COUNT(*) AS count FROM timers');

  return {
    findById(id) {
      return findByIdStmt.get(id) || null;
    },

    findAll({ limit = 100, offset = 0 } = {}) {
      return findAllStmt.all(limit, offset);
    },

    count() {
      return countAllStmt.get().count;
    },

    findByStatus(status) {
      return findByStatusStmt.all(status);
    },

    findDue(nowIso) {
      return findDueStmt.all(nowIso);
    },

    findOverduePending(nowIso) {
      return findOverduePendingStmt.all(nowIso);
    },

    findExecuting() {
      return findExecutingStmt.all();
    },

    create({ deviceId, name, action, executeAt, nowIso }) {
      const info = insertStmt.run(deviceId, name, action ? 1 : 0, executeAt, nowIso, nowIso);
      return findByIdStmt.get(info.lastInsertRowid);
    },

    claimForExecution(id, requestId, nowIso) {
      const info = claimForExecutionStmt.run(requestId, nowIso, id);
      return info.changes === 1;
    },

    markExecuted(id, executedAtIso, nowIso) {
      markExecutedStmt.run(executedAtIso, nowIso, id);
      return findByIdStmt.get(id);
    },

    markFailed(id, errorMessage, nowIso) {
      markFailedStmt.run(errorMessage, nowIso, id);
      return findByIdStmt.get(id);
    },

    cancelPending(id, nowIso) {
      const info = cancelPendingStmt.run(nowIso, id);
      if (info.changes !== 1) {
        return null;
      }
      return findByIdStmt.get(id);
    }
  };
}

