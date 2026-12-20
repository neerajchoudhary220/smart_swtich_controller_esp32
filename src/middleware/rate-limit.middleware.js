import rateLimit from 'express-rate-limit';
import { sendError } from '../utils/response.js';

export function createRateLimiters(config) {
  const skipInTest = () => config.isTest;

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    handler: (_req, res) => {
      sendError(res, 429, 'RATE_LIMITED', 'Too many login attempts. Please try again later.');
    }
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    handler: (_req, res) => {
      sendError(res, 429, 'RATE_LIMITED', 'Too many requests. Please slow down.');
    }
  });

  const commandLimiter = rateLimit({
    windowMs: 10 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    handler: (_req, res) => {
      sendError(res, 429, 'RATE_LIMITED', 'Too many switch commands. Please wait a moment.');
    }
  });

  return {
    loginLimiter,
    apiLimiter,
    commandLimiter
  };
}

