export function sendSuccess(res, data = null, statusCode = 200, meta = undefined) {
  const payload = { ok: true };
  if (data !== null && data !== undefined) {
    payload.data = data;
  }
  if (meta !== undefined) {
    payload.meta = meta;
  }
  return res.status(statusCode).json(payload);
}

export function sendError(res, statusCode, code, message, details = undefined) {
  const payload = {
    ok: false,
    error: {
      code,
      message
    }
  };
  if (details !== undefined && details !== null) {
    payload.error.details = details;
  }
  return res.status(statusCode).json(payload);
}

