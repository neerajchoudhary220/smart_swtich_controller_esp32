import { AppError } from '../utils/errors.js';
import { sendError } from '../utils/response.js';

export function notFoundHandler(req, res) {
  if (req.path.startsWith('/api/')) {
    return sendError(res, 404, 'NOT_FOUND', `API endpoint not found: ${req.method} ${req.path}`);
  }
  return res.status(404).send('Not Found');
}

export function createErrorHandler(logger) {
  return (err, req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body');
    }

    if (err instanceof AppError) {
      return sendError(res, err.statusCode, err.code, err.message, err.details);
    }

    logger.error('Unhandled request error', {
      method: req.method,
      path: req.path,
      error: err.message
    });

    return sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred');
  };
}

