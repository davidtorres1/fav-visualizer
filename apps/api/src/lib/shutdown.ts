import type { FastifyBaseLogger } from 'fastify';

/** Closes the process in order on a signal, or after `deadlineMs` anyway. */
export function closeOnSignal(logger: FastifyBaseLogger, deadlineMs: number, close: () => Promise<void>) {
  let isClosing = false;

  const closeProcess = async (signalName: NodeJS.Signals) => {
    if (isClosing) {
      return;
    }

    isClosing = true;

    logger.info({ signal: signalName }, 'shutting down');

    // Something stalled would otherwise keep the process alive for good.
    setTimeout(() => {
      logger.error('shutdown deadline passed, exiting');

      process.exit(1);
    }, deadlineMs).unref();

    try {
      await close();
    } catch (closeError) {
      logger.error({ err: closeError }, 'shutdown failed');

      process.exitCode = 1;
    }
  };

  process.on('SIGTERM', (signalName) => void closeProcess(signalName));
  process.on('SIGINT', (signalName) => void closeProcess(signalName));
}
