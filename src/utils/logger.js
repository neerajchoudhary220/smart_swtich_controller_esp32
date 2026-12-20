const LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3
};

export function createLogger(env = 'development') {
  const threshold = env === 'test' ? LEVELS.error : env === 'production' ? LEVELS.info : LEVELS.debug;

  function log(level, message, meta) {
    if (LEVELS[level] > threshold) {
      return;
    }
    const timestamp = new Date().toISOString();
    const safeMeta = meta ? ` ${JSON.stringify(redactSensitive(meta))}` : '';
    const line = `[${timestamp}] [${level.toUpperCase()}] ${message}${safeMeta}`;
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  return {
    error: (msg, meta) => log('error', msg, meta),
    warn: (msg, meta) => log('warn', msg, meta),
    info: (msg, meta) => log('info', msg, meta),
    debug: (msg, meta) => log('debug', msg, meta)
  };
}

const SENSITIVE_KEYS = /token|password|secret|cookie|authorization|csrf/i;

export function redactSensitive(value) {
  if (!value || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  const output = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEYS.test(key)) {
      output[key] = '[REDACTED]';
    } else if (val && typeof val === 'object') {
      output[key] = redactSensitive(val);
    } else {
      output[key] = val;
    }
  }
  return output;
}

