export function createActivityRepository(db) {
  const insertStmt = db.prepare(`
    INSERT INTO activity_logs (device_id, event_type, message, source, request_id, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const findByIdStmt = db.prepare('SELECT * FROM activity_logs WHERE id = ?');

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
    }
  };
}

