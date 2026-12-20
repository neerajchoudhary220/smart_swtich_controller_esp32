export function createSessionRepository(db) {
  const insertStmt = db.prepare(`
    INSERT INTO sessions (user_id, token_hash, csrf_token, user_agent, ip_address, expires_at, created_at, last_active_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const findActiveByTokenHashStmt = db.prepare(`
    SELECT s.*, u.username
    FROM sessions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `);

  const touchStmt = db.prepare(`
    UPDATE sessions SET last_active_at = ? WHERE id = ?
  `);

  const deleteByTokenHashStmt = db.prepare(`
    DELETE FROM sessions WHERE token_hash = ?
  `);

  const deleteExpiredStmt = db.prepare(`
    DELETE FROM sessions WHERE expires_at <= ?
  `);

  const deleteByUserIdStmt = db.prepare(`
    DELETE FROM sessions WHERE user_id = ?
  `);

  return {
    create({ userId, tokenHash, csrfToken, userAgent, ipAddress, expiresAt, now }) {
      const info = insertStmt.run(
        userId,
        tokenHash,
        csrfToken,
        userAgent || null,
        ipAddress || null,
        expiresAt,
        now,
        now
      );
      return info.lastInsertRowid;
    },

    findActiveByTokenHash(tokenHash, nowIso) {
      return findActiveByTokenHashStmt.get(tokenHash, nowIso) || null;
    },

    touch(id, nowIso) {
      touchStmt.run(nowIso, id);
    },

    deleteByTokenHash(tokenHash) {
      return deleteByTokenHashStmt.run(tokenHash).changes;
    },

    deleteExpired(nowIso) {
      return deleteExpiredStmt.run(nowIso).changes;
    },

    deleteByUserId(userId) {
      return deleteByUserIdStmt.run(userId).changes;
    }
  };
}

