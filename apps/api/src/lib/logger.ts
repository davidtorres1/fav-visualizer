import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { Config } from '../config.ts';

/** Keys whose values never reach the log (TD §7). `set-cookie` carries the session too. */
export const REDACTED_KEYS = ['authorization', 'cookie', 'set-cookie', 'token', 'password', 'x-api-key', 'apiKey'];

// pino can't redact a key at any depth, so list it at each depth up to 3:
// `req.headers.authorization` is depth 2, `err.config.headers.cookie` is depth 3.
const redactPaths = REDACTED_KEYS.flatMap((redactedKey) =>
  [0, 1, 2, 3].map((nestingDepth) => '*.'.repeat(nestingDepth) + `["${redactedKey}"]`),
);

export function loggerOptions(logConfig: Pick<Config, 'LOG_LEVEL'>): LoggerOptions {
  return {
    level: logConfig.LOG_LEVEL,
    redact: { paths: redactPaths, censor: '[Redacted]' },
  };
}

/** One logger per process; Fastify gets it as `loggerInstance` (1.11). */
export function createLogger(
  logConfig: Pick<Config, 'LOG_LEVEL'>,
  logDestination?: DestinationStream,
): Logger {
  return logDestination ? pino(loggerOptions(logConfig), logDestination) : pino(loggerOptions(logConfig));
}
