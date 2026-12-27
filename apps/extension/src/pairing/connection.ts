import { pairBrowser } from '../api/client.ts';
import type { Outbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { forgetSnapshotRequests, requestSnapshot } from '../storage/snapshot-request.ts';
import { storedSyncStatus } from '../storage/sync-state.ts';
import { storedAppFolderId } from '../sync/app-folder.ts';
import { forgetOps } from '../sync/pull.ts';
import { forgetSnapshotProgress } from '../sync/snapshot.ts';
import type { SyncEngine } from '../sync/sync-engine.ts';
import { detectBrowser } from './detect-browser.ts';

export interface ConnectionDeps {
  outbox: Outbox;
  syncEngine: SyncEngine;
}

/** Trades the code for a token, and asks for a snapshot of every bookmark. */
export async function connectBrowser(
  { code, name }: { code: string; name: string },
  { outbox, syncEngine }: ConnectionDeps,
): Promise<void> {
  const { deviceId, token } = await pairBrowser({
    code,
    name,
    browser: detectBrowser(),
    extensionVersion: chrome.runtime.getManifest().version,
  });

  // Alone, so that a sync for an earlier pairing can't write its progress after this.
  await syncEngine.runAlone(async () => {
    // To the server this is a new device, so nothing from an earlier pairing counts.
    await forgetSyncState(outbox);

    await requestSnapshot();

    // Last, because it's what starts the sync.
    await storedPairing.set({ status: 'paired', deviceId, token });
  });
}

/** Stops syncing. The server only learns of it in the web app, where the browser can be disconnected. */
export async function disconnectBrowser({ outbox, syncEngine }: ConnectionDeps): Promise<void> {
  // Right away: a sync that is running can't send anything after this.
  await storedPairing.clear();

  await syncEngine.runAlone(() => forgetSyncState(outbox));
}

async function forgetSyncState(outbox: Outbox): Promise<void> {
  await outbox.clear();

  await forgetSnapshotProgress();

  await Promise.all([forgetOps(), storedAppFolderId.clear(), forgetSnapshotRequests(), storedSyncStatus.clear()]);
}
