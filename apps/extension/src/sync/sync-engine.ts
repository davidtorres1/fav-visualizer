import { storedPairing } from '../storage/pairing.ts';
import { storeSyncError, storedSyncStatus } from '../storage/sync-state.ts';
import { uploadSnapshot } from './snapshot.ts';

export type SyncEngine = ReturnType<typeof createSyncEngine>;

/** Sends what the server doesn't have yet, one thing at a time. Create it once per worker. */
export function createSyncEngine() {
  let lastTask: Promise<unknown> = Promise.resolve();

  let isSyncQueued = false;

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

      await syncOnce();
    });
  }

  return { runAlone, sync };
}

async function syncOnce(): Promise<void> {
  try {
    if ((await storedPairing.get()).status !== 'paired') {
      return;
    }

    // Until there's none left: another may have been asked for meanwhile.
    while (await uploadSnapshot()) {
      await storedSyncStatus.set({ lastSyncedAt: new Date().toISOString() });
    }
  } catch (syncError) {
    console.warn('Sync failed; the next alarm tries again.', syncError);

    await storeSyncError(syncError instanceof Error ? syncError.message : String(syncError)).catch((storageError: unknown) => {
      console.warn('The problem could not be stored for the popup.', storageError);
    });
  }
}
