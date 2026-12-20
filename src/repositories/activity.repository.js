export function createActivityRepository(db) {
  const insertStmt = db.prepare(`
    INSERT INTO activity_logs (device_id, event_type, message, source, request_id, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const findByIdStmt = db.prepare('SELECT * FROM activity_logs WHERE id = ?');
  const deleteByIdStmt = db.prepare('DELETE FROM activity_logs WHERE id = ?');

  function formatRow(row) {
    if (!row) {
      return null;
    }
    let metadata = null;
    if (row.metadata) {
      try {
        metadata = JSON.parse(row.metadata);
      } catch {
        metadata = null;
      }
    }
    return {
      ...row,
      metadata
    };
  }

  return {
    create({ deviceId = null, eventType, message, source, requestId = null, metadata = null, nowIso }) {
      const info = insertStmt.run(
        deviceId,
        eventType,
        message,
        source,
        requestId,
        metadata ? JSON.stringify(metadata) : null,
        nowIso
      );
      return formatRow(findByIdStmt.get(info.lastInsertRowid));
    },

    query({ eventType, source, deviceId, search, page = 1, limit = 25 } = {}) {
      const conditions = [];
      const params = [];

      if (eventType) {
        conditions.push('event_type = ?');
        params.push(eventType);
      }
      if (source) {
        conditions.push('source = ?');
        params.push(source);
      }
      if (deviceId) {
        conditions.push('device_id = ?');
        params.push(deviceId);
      }
      if (search) {
        conditions.push('(message LIKE ? OR event_type LIKE ?)');
        const pattern = `%${search}%`;
        params.push(pattern, pattern);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const totalRow = db
        .prepare(`SELECT COUNT(*) AS total FROM activity_logs ${whereClause}`)
        .get(...params);

      const offset = (page - 1) * limit;
      const rows = db
        .prepare(`
          SELECT * FROM activity_logs
          ${whereClause}
          ORDER BY created_at DESC, id DESC
          LIMIT ? OFFSET ?
        `)
        .all(...params, limit, offset);

      return {
        items: rows.map(formatRow),
        pagination: {
          page,
          limit,
          total: totalRow.total,
          totalPages: Math.max(1, Math.ceil(totalRow.total / limit))
        }
      };
    },

    deleteById(id) {
      return deleteByIdStmt.run(id).changes > 0;
    },

    deleteBulk({ all = false, olderThanIso, eventType, source, deviceId } = {}) {
      let deleted = 0;

      if (all && !olderThanIso && !eventType && !source && !deviceId) {
        deleted = db.prepare('DELETE FROM activity_logs').run().changes;
      } else {
        const conditions = [];
        const params = [];

        if (olderThanIso) {
          conditions.push('created_at < ?');
          params.push(olderThanIso);
        }
        if (eventType) {
          conditions.push('event_type = ?');
          params.push(eventType);
        }
        if (source) {
          conditions.push('source = ?');
          params.push(source);
        }
        if (deviceId) {
          conditions.push('device_id = ?');
          params.push(deviceId);
        }

        if (conditions.length === 0) {
          return 0;
        }

        const whereClause = `WHERE ${conditions.join(' AND ')}`;
        deleted = db.prepare(`DELETE FROM activity_logs ${whereClause}`).run(...params).changes;
      }

      // Reclaim SQLite disk space after full clear or large batch deletions
      if (deleted > 0 && (all || deleted >= 100)) {
        try {
          db.pragma('wal_checkpoint(TRUNCATE)');
          db.exec('VACUUM');
        } catch {
          // Ignore if DB is busy
        }
      }

      return deleted;
    }
  };
}

