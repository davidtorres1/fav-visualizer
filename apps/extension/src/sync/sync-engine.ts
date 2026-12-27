import type { BatchQueue } from '../sources/batch-queue.ts';
import { sendWaitingBatches } from '../sources/batch-sender.ts';
import type { Outbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storeSyncError, storedSyncStatus } from '../storage/sync-state.ts';
import type { EchoGuard } from './echo-guard.ts';
import { sendWaitingEvents } from './event-sender.ts';
import { pullOps } from './pull.ts';
import { isSnapshotUnfinished, uploadSnapshot } from './snapshot.ts';

export type SyncEngine = ReturnType<typeof createSyncEngine>;

export interface SyncEngineDeps {
  outbox: Outbox;
  batchQueue: BatchQueue;
  echoGuard: EchoGuard;
  /** Resolves once the changes until now are in the outbox. */
  whenCollected: () => Promise<void>;
}

/** Sends what the server doesn't have yet and does what it asks for, one thing at a time. Create it once per worker. */
export function createSyncEngine(syncDeps: SyncEngineDeps) {
  let lastTask: Promise<unknown> = Promise.resolve();

  let isSyncQueued = false;

  let hasLastSyncFailed = false;

  /** Whether new events were left for later since the last sync started. */
  let hasSkippedEvents = false;

  /** Runs `task` when no other is running, so that pairing and syncing never overlap. */
  function runAlone<TaskResult>(task: () => Promise<TaskResult>): Promise<TaskResult> {
    const taskResult = lastTask.then(task, task);

    lastTask = taskResult.catch(() => undefined);

    return taskResult;
  }

  /** Never rejects: a problem is stored for the popup, and the next alarm tries again. */
  async function sync(): Promise<void> {
    // One that hasn't started yet will see everything stored until now.
    if (isSyncQueued) {
      return;
    }

    isSyncQueued = true;

    await runAlone(async () => {
      isSyncQueued = false;

      hasSkippedEvents = false;

      hasLastSyncFailed = !(await syncOnce(syncDeps));
    });

    // Stored after this sync's last look, but before it was known to work.
    if (!hasLastSyncFailed && hasSkippedEvents) {
      await sync();
    }
  }

  return {
    runAlone,
    sync,

    /**
     * For each new change. While the server can't be reached, those wait for the
     * alarm: trying for every one would read the whole outbox each time, and slow
     * down storing the next ones, which only exist in memory until then.
     */
    async syncNewEvents(): Promise<void> {
      if (hasLastSyncFailed) {
        hasSkippedEvents = true;

        return;
      }

      await sync();
    },
  };
}

/** Returns false after a problem. */
async function syncOnce({ outbox, batchQueue, echoGuard, whenCollected }: SyncEngineDeps): Promise<boolean> {
  try {
    if ((await storedPairing.get()).status !== 'paired') {
      return true;
    }

    await sendEverything(outbox);

    const sendEvents = async () => {
      await whenCollected();

      await sendWaitingEvents(outbox);
    };

    // Only after a snapshot was sent whole: it would miss a bookmark added now, and
    // the server would take that for a deleted one.
    if (await pullOps({ echoGuard, sendEvents })) {
      await sendEverything(outbox);
    }

    // Last, because this browser's own bookmarks matter more.
    await sendWaitingBatches(batchQueue);

    // Disconnected meanwhile: then there's nothing to show.
    if ((await storedPairing.get()).status === 'paired') {
      await storedSyncStatus.set({ lastSyncedAt: new Date().toISOString() });
    }

    return true;
  } catch (syncError) {
    console.warn('Sync failed; the next alarm tries again.', syncError);

    await storeSyncError(syncError instanceof Error ? syncError.message : String(syncError)).catch((storageError: unknown) => {
      console.warn('The problem could not be stored for the popup.', storageError);
    });

    return false;
  }
}

async function sendEverything(outbox: Outbox): Promise<void> {
  let hasSentSnapshot: boolean;

  do {
    // Events wait for a snapshot that has started: the server takes it as the
    // whole truth, and would remove a bookmark that is newer than it.
    if (!(await isSnapshotUnfinished())) {
      await sendWaitingEvents(outbox);
    }

    hasSentSnapshot = await uploadSnapshot();

    // Then again, for what happened during the snapshot.
  } while (hasSentSnapshot);
}
