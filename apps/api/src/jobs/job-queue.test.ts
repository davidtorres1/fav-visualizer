import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { setTimeout as sleepMs } from 'node:timers/promises';
import { createMemoryLogger } from '../../test/helpers/fakes.ts';
import { cloneTemplate } from '../../test/helpers/test-db.ts';
import { waitUntil } from '../../test/helpers/wait-until.ts';
import { createJobQueue } from './job-queue.ts';
import { TRANSIENT_RETRIES } from './queues.ts';
import { PermanentJobError } from './registry.ts';

interface TestPayloads {
  greet: { name: string };
  nightly: object;
  visit: { host: string };
  tidy: object;
}

const { db, url, close: closeTestDb } = await cloneTemplate();

const { logger, loggedLines } = createMemoryLogger();

const createTestQueue = (appName: 'fav-api' | 'fav-worker', retryLimit = 2) =>
  createJobQueue<TestPayloads>(appName, {
    config: { DATABASE_URL: url },
    logger,
    pollingIntervalSeconds: 0.5,
    definitions: {
      greet: { options: { retryLimit, retryDelay: 0 }, concurrency: 2 },
      nightly: { options: TRANSIENT_RETRIES, concurrency: 1, cron: '0 3 * * *' },
      visit: { options: {}, policy: 'singleton', concurrency: 3 },
      tidy: { options: {}, policy: 'stately', concurrency: 1 },
    },
  });

const apiQueue = createTestQueue('fav-api');

const workerQueue = createTestQueue('fav-worker');

const attemptedNames: string[] = [];

/** How many visits are going on, and the most there were at once. */
const visitsByHost = new Map<string, { current: number; most: number; total: number }>();

let mostHostsAtOnce = 0;

const countAttempts = (name: string) => attemptedNames.filter((attemptedName) => attemptedName === name).length;

await workerQueue.work({
  greet: async ({ name }) => {
    attemptedNames.push(name);

    if (name === 'flaky' && countAttempts(name) === 1) {
      throw new Error('Try again');
    }

    if (name === 'broken') {
      throw new Error('Always');
    }

    if (name === 'impossible') {
      throw new PermanentJobError('Never');
    }
  },
  visit: async ({ host }) => {
    const hostVisits = visitsByHost.get(host) ?? { current: 0, most: 0, total: 0 };

    visitsByHost.set(host, hostVisits);

    hostVisits.current++;

    hostVisits.total++;

    hostVisits.most = Math.max(hostVisits.most, hostVisits.current);

    mostHostsAtOnce = Math.max(mostHostsAtOnce, [...visitsByHost.values()].filter(({ current }) => current > 0).length);

    await sleepMs(300);

    hostVisits.current--;
  },
});

after(async () => {
  await apiQueue.stop();

  await workerQueue.stop();

  await closeTestDb();
});

const greet = (...names: string[]) =>
  db.begin((transaction) =>
    apiQueue.enqueue(
      transaction,
      'greet',
      names.map((name) => ({ data: { name } })),
    ),
  );

describe('a job', () => {
  test('exists only if its transaction commits', async () => {
    await assert.rejects(
      db.begin(async (transaction) => {
        await apiQueue.enqueue(transaction, 'greet', [{ data: { name: 'rolled back' } }]);

        throw new Error('Changed my mind');
      }),
      /Changed my mind/,
    );

    await greet('committed', 'with "quotes" and ünïcode');

    await waitUntil(() => {
      assert.deepEqual(attemptedNames.toSorted(), ['committed', 'with "quotes" and ünïcode']);
    });
  });

  test('waits until its transaction commits', async () => {
    await db.begin(async (transaction) => {
      await apiQueue.enqueue(transaction, 'greet', [{ data: { name: 'patient' } }]);

      await new Promise((resolve) => setTimeout(resolve, 1_200));

      assert.equal(countAttempts('patient'), 0);
    });

    await waitUntil(() => {
      assert.equal(countAttempts('patient'), 1);
    });
  });

  test('is tried again after an error, unless that is permanent', async () => {
    await greet('flaky', 'impossible');

    await waitUntil(() => {
      assert.equal(countAttempts('flaky'), 2);
    });

    assert.equal(countAttempts('impossible'), 1);
    assert.ok(loggedLines.some(({ msg }) => msg === 'a job cannot be done'));
  });

  test('that keeps failing is given up, and logged with what it was about', async () => {
    await greet('broken');

    await waitUntil(() => {
      const deadJobLine = loggedLines.find(({ msg }) => msg === 'a job failed for good');

      assert.equal(deadJobLine?.queue, 'greet');
      assert.deepEqual(deadJobLine?.data, { name: 'broken' });
      assert.match(JSON.stringify(deadJobLine?.output), /Always/);
    });

    assert.equal(countAttempts('broken'), 3);
    // The one that can't be done isn't a failure of the queue.
    assert.equal(countAttempts('impossible'), 1);
  });
});

test('jobs with the same key wait for each other, and not for the others', async () => {
  const visitJobs = ['a.example', 'a.example', 'a.example', 'b.example'].map((host) => ({
    data: { host },
    singletonKey: host,
  }));

  await db.begin((transaction) => apiQueue.enqueue(transaction, 'visit', visitJobs));

  await waitUntil(() => {
    assert.deepEqual(visitsByHost.get('a.example'), { current: 0, most: 1, total: 3 });
    assert.deepEqual(visitsByHost.get('b.example'), { current: 0, most: 1, total: 1 });
  });

  assert.equal(mostHostsAtOnce, 2);
});

test('schedules are registered, and old ones removed', async () => {
  const listSchedules = () => db`select name, cron from pgboss.schedule`;

  assert.deepEqual([...(await listSchedules())], [{ name: 'nightly', cron: '0 3 * * *' }]);

  const nextVersion = createJobQueue<Pick<TestPayloads, 'greet'>>('fav-worker', {
    config: { DATABASE_URL: url },
    logger,
    definitions: { greet: { options: { retryLimit: 7 }, concurrency: 1 } },
  });

  await nextVersion.work({});

  await nextVersion.stop();

  assert.deepEqual([...(await listSchedules())], []);

  const [greetQueue] = await db`select retry_limit from pgboss.queue where name = 'greet'`;

  assert.equal(greetQueue?.retryLimit, 7);
});

test('after a failed start, the next job tries again', async () => {
  const failingQueue = createJobQueue<TestPayloads>('fav-api', {
    config: { DATABASE_URL: url },
    logger,
    definitions: { greet: { options: {}, concurrency: 1 }, nightly: { options: {}, concurrency: 1 }, visit: { options: {}, concurrency: 1 }, tidy: { options: {}, concurrency: 1 } },
  });

  await db`update pgboss.version set version = 1`;

  const [currentVersion] = await db<{ version: number }[]>`select version from pgboss.version`;

  assert.equal(currentVersion?.version, 1);

  await assert.rejects(failingQueue.start(), /requires migrations/);

  await db`update pgboss.version set version = 1000`;

  await failingQueue.start();

  await failingQueue.stop();
});

test('of a stately queue, one job runs and at most one waits', async () => {
  const lateQueue = createTestQueue('fav-worker');

  after(async () => {
    await lateQueue.stop();
  });

  await db.begin(async (transaction) => {
    for (let jobCount = 0; jobCount < 5; jobCount++) {
      await apiQueue.enqueue(transaction, 'tidy', [{ data: {} }]);
    }
  });

  const runs = { current: 0, most: 0, total: 0 };

  await lateQueue.work({
    tidy: async () => {
      runs.current++;

      runs.total++;

      runs.most = Math.max(runs.most, runs.current);

      // While it runs, as the tagging does.
      if (runs.total < 3) {
        await db.begin((transaction) => apiQueue.enqueue(transaction, 'tidy', [{ data: {} }, { data: {} }]));
      }

      await sleepMs(100);

      runs.current--;
    },
  });

  await waitUntil(() => {
    assert.deepEqual([runs.total, runs.current], [3, 0]);
  });

  await sleepMs(1_200);

  assert.deepEqual(runs, { current: 0, most: 1, total: 3 });
});
