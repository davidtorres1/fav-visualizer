import { afterEach } from 'vitest';
import { mswServer } from './msw.ts';

// A test may end while its worker is still syncing. What that stores next would
// land in the fake browser of the test after it. So each test waits for its worker.

const QUIET_CHECKS = 3;

const CHECK_EVERY_MS = 10;

const LONGEST_WAIT_MS = 10_000;

const openRequestIds = new Set<string>();

let storageCallCount = 0;

/** For the fake storage: everything the worker does passes through it. */
export function noteStorageCall() {
  storageCallCount++;
}

mswServer.events.on('request:start', ({ requestId }) => {
  openRequestIds.add(requestId);
});

mswServer.events.on('request:end', ({ requestId }) => {
  openRequestIds.delete(requestId);
});

/** Resolves once the worker does nothing anymore. */
export async function waitUntilIdle() {
  const deadline = Date.now() + LONGEST_WAIT_MS;

  let quietChecks = 0;

  while (quietChecks < QUIET_CHECKS) {
    if (Date.now() > deadline) {
      throw new Error('The worker is still busy after the test');
    }

    const earlierCallCount = storageCallCount;

    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));

    quietChecks = storageCallCount === earlierCallCount && openRequestIds.size === 0 ? quietChecks + 1 : 0;
  }
}

afterEach(waitUntilIdle);
