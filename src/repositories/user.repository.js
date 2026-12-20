export function createUserRepository(db) {
  const findByUsernameStmt = db.prepare('SELECT * FROM users WHERE username = ?');
  const findByIdStmt = db.prepare('SELECT id, username, created_at, updated_at FROM users WHERE id = ?');
  const countUsersStmt = db.prepare('SELECT COUNT(*) AS count FROM users');
  const insertStmt = db.prepare(`
    INSERT INTO users (username, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?)
  `);
  const updatePasswordStmt = db.prepare(`
    UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?
  `);

  return {
    findByUsername(username) {
      return findByUsernameStmt.get(username) || null;
    },

    findById(id) {
      return findByIdStmt.get(id) || null;
    },

    count() {
      return countUsersStmt.get().count;
    },

    create({ username, passwordHash, now }) {
      const info = insertStmt.run(username, passwordHash, now, now);
      return findByIdStmt.get(info.lastInsertRowid);
    },

    updatePassword(id, passwordHash, now) {
      updatePasswordStmt.run(passwordHash, now, id);
      return findByIdStmt.get(id);
    }
  };
}

