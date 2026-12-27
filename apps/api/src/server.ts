import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { createDb } from './db/client.ts';
import { systemClock } from './lib/clock.ts';
import { createLogger } from './lib/logger.ts';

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
  });

  let isClosing = false;

  const closeServer = async (signalName: NodeJS.Signals) => {
    if (isClosing) {
      return;
    }

    isClosing = true;

    serverLogger.info({ signal: signalName }, 'shutting down');

    // A stalled request would otherwise keep the process alive for good.
    setTimeout(() => {
      serverLogger.error('shutdown deadline passed, exiting');

      process.exit(1);
    }, SHUTDOWN_DEADLINE_MS).unref();

    try {
      await app.close();
    } catch (closeError) {
      serverLogger.error({ err: closeError }, 'shutdown failed');

      process.exitCode = 1;
    }
  };

  process.on('SIGTERM', (signalName) => void closeServer(signalName));
  process.on('SIGINT', (signalName) => void closeServer(signalName));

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
