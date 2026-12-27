import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { createDb } from './db/client.ts';
import { createJobQueue } from './jobs/job-queue.ts';
import { systemClock } from './lib/clock.ts';
import { createLogger } from './lib/logger.ts';
import { closeOnSignal } from './lib/shutdown.ts';

/** How long open requests get to finish before the process exits anyway. */
const SHUTDOWN_DEADLINE_MS = 10_000;

async function startServer() {
  const serverConfig = loadConfig();

  const serverLogger = createLogger(serverConfig);

  const app = await buildApp({
    config: serverConfig,
    db: createDb(serverConfig, 'fav-api'),
    clock: systemClock,
    logger: serverLogger,
    jobQueue: createJobQueue('fav-api', { config: serverConfig, logger: serverLogger }),
  });

  closeOnSignal(serverLogger, SHUTDOWN_DEADLINE_MS, () => app.close());

  await app.listen({ host: serverConfig.HOST, port: serverConfig.PORT });
}

try {
  await startServer();
} catch (startupError) {
  // A config error is a message for a person, not a stack trace.
  console.error(startupError instanceof ConfigError ? startupError.message : startupError);

  // Exit even if the pool still holds a connection.
  process.exit(1);
}
