import { createLogger } from '../../src/lib/logger.ts';

export type LoggedLine = Record<string, unknown>;

/** The real logger, redaction included, writing to an array. */
export function createMemoryLogger() {
  const loggedLines: LoggedLine[] = [];

  const memoryDestination = {
    write: (jsonLine: string) => {
      loggedLines.push(JSON.parse(jsonLine) as LoggedLine);
    },
  };

  return { loggedLines, logger: createLogger({ LOG_LEVEL: 'info' }, memoryDestination) };
}
