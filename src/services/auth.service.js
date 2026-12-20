import { hashPassword, verifyPassword, generateRandomToken, sha256Hex } from '../utils/crypto.js';
import { nowUtcIso } from '../utils/time.js';
import { UnauthorizedError } from '../utils/errors.js';

export function createAuthService({
  config,
  userRepository,
  sessionRepository,
  activityService,
  logger
}) {
  async function ensureDefaultAdmin() {
    if (userRepository.count() > 0) {
      return false;
    }

    const { username, password } = config.admin;
    if (!password || password === 'replace-with-secure-password') {
      logger.warn(
        'No admin user exists yet. Set ADMIN_PASSWORD in .env and run "npm run init-admin".'
      );
      return false;
    }

    const now = nowUtcIso();
    const passwordHash = await hashPassword(password);
    userRepository.create({ username, passwordHash, now });
    logger.info(`Initialized default admin user "${username}".`);
    return true;
  }

  async function login({ username, password, userAgent, ipAddress }) {
    const user = userRepository.findByUsername(username);
    if (!user) {
      activityService.record({
        deviceId: null,
        eventType: 'auth_failed',
        message: `Failed dashboard login attempt for unknown user "${username}"`,
        source: 'Auth',
        metadata: { ip: ipAddress || null }
      });
      throw new UnauthorizedError('Invalid username or password', 'INVALID_CREDENTIALS');
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      activityService.record({
        deviceId: null,
        eventType: 'auth_failed',
        message: `Failed dashboard login attempt for user "${username}"`,
        source: 'Auth',
        metadata: { ip: ipAddress || null }
      });
      throw new UnauthorizedError('Invalid username or password', 'INVALID_CREDENTIALS');
    }

    const rawToken = generateRandomToken(32);
    const tokenHash = sha256Hex(rawToken);
    const csrfToken = generateRandomToken(24);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.session.ttlMs).toISOString();

    sessionRepository.create({
      userId: user.id,
      tokenHash,
      csrfToken,
      userAgent,
      ipAddress,
      expiresAt,
      now: now.toISOString()
    });

    sessionRepository.deleteExpired(now.toISOString());

    return {
      sessionToken: rawToken,
      csrfToken,
      expiresAt,
      user: {
        id: user.id,
        username: user.username
      }
    };
  }

  function validateSession(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') {
      return null;
    }
    const tokenHash = sha256Hex(rawToken);
    const nowIso = nowUtcIso();
    const session = sessionRepository.findActiveByTokenHash(tokenHash, nowIso);
    if (!session) {
      return null;
    }
    sessionRepository.touch(session.id, nowIso);
    return {
      id: session.id,
      userId: session.user_id,
      username: session.username,
      csrfToken: session.csrf_token,
      expiresAt: session.expires_at
    };
  }

  function logout(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') {
      return;
    }
    sessionRepository.deleteByTokenHash(sha256Hex(rawToken));
  }

  function cleanupExpiredSessions() {
    return sessionRepository.deleteExpired(nowUtcIso());
  }

  return {
    ensureDefaultAdmin,
    login,
    validateSession,
    logout,
    cleanupExpiredSessions
  };
}

