import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { Config } from '../config.ts';

/** Keys whose values never reach the log (TD §7). `set-cookie` carries the session too. */
export const REDACTED_KEYS = ['authorization', 'cookie', 'set-cookie', 'token', 'password'];

// pino can't redact a key at any depth, so list it at each depth up to 3:
// `req.headers.authorization` is depth 2, `err.config.headers.cookie` is depth 3.
const redactPaths = REDACTED_KEYS.flatMap((key) =>
  [0, 1, 2, 3].map((depth) => '*.'.repeat(depth) + `["${key}"]`),
);

export function loggerOptions(config: Pick<Config, 'LOG_LEVEL'>): LoggerOptions {
  return {
    level: config.LOG_LEVEL,
    redact: { paths: redactPaths, censor: '[Redacted]' },
  };
}

/** One logger per process; Fastify gets it as `loggerInstance` (1.11). */
export function createLogger(
  config: Pick<Config, 'LOG_LEVEL'>,
  destination?: DestinationStream,
): Logger {
  return destination ? pino(loggerOptions(config), destination) : pino(loggerOptions(config));
}
