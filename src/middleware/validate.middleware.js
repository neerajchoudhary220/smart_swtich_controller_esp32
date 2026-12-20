import { BadRequestError } from '../utils/errors.js';

export function validate(schema, target = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }));
      return next(
        new BadRequestError(
          details[0]?.message || 'Validation failed',
          'VALIDATION_ERROR',
          details
        )
      );
    }
    req[target] = result.data;
    return next();
  };
}

