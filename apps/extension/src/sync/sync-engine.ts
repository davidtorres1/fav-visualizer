import type { Outbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storeSyncError, storedSyncStatus } from '../storage/sync-state.ts';
import { sendWaitingEvents } from './event-sender.ts';
import { isSnapshotUnfinished, uploadSnapshot } from './snapshot.ts';

export type SyncEngine = ReturnType<typeof createSyncEngine>;

/** Sends what the server doesn't have yet, one thing at a time. Create it once per worker. */
export function createSyncEngine(outbox: Outbox) {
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

      hasLastSyncFailed = !(await syncOnce(outbox));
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
async function syncOnce(outbox: Outbox): Promise<boolean> {
  try {
    if ((await storedPairing.get()).status !== 'paired') {
      return true;
    }

    if (await sendEverything(outbox)) {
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

/** Returns whether there was anything to send. */
async function sendEverything(outbox: Outbox): Promise<boolean> {
  let hasSentAnything = false;

  let hasSentSnapshot: boolean;

  do {
    // Events wait for a snapshot that has started: the server takes it as the
    // whole truth, and would remove a bookmark that is newer than it.
    if (!(await isSnapshotUnfinished()) && (await sendWaitingEvents(outbox))) {
      hasSentAnything = true;
    }

    hasSentSnapshot = await uploadSnapshot();

    hasSentAnything ||= hasSentSnapshot;

    // Then again, for what happened during the snapshot.
  } while (hasSentSnapshot);

  return hasSentAnything;
}
