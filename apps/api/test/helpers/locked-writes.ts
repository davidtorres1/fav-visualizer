import { setTimeout as sleepMs } from 'node:timers/promises';
import type { DbPool } from '../../src/db/client.ts';
import { lockBookmarkWrites } from '../../src/db/locks.ts';

/**
 * Sends a request that has to wait for the bookmark lock, runs `whileWaiting`
 * once it does, then lets it go on and returns its response.
 */
export async function respondAfterLockWait<Response>(
  db: DbPool,
  sendRequest: () => PromiseLike<Response>,
  whileWaiting: () => PromiseLike<unknown>,
): Promise<Response> {
  const waitingRequest = await db.begin(async (transaction) => {
    await lockBookmarkWrites(transaction);

    // `then` sends an injected request right away. In an object, because
    // returning the promise itself would make this transaction wait for it.
    const sentRequest = { response: sendRequest().then((response) => response) };

    while (!(await hasLockWaiter(db))) {
      await sleepMs(5);
    }

    await whileWaiting();

    return sentRequest;
  });

  return waitingRequest.response;
}

async function hasLockWaiter(db: DbPool): Promise<boolean> {
  const [waitingLocks] = await db<{ count: number }[]>`
    select count(*) from pg_locks
    where locktype = 'advisory' and not granted
      and database = (select oid from pg_database where datname = current_database())`;

  return waitingLocks!.count > 0;
}
