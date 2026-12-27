import { pairBrowser } from '../api/client.ts';
import { storedOpCursor } from '../storage/op-cursor.ts';
import type { Outbox } from '../storage/outbox.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storedSnapshotRequest, storedSyncStatus } from '../storage/sync-state.ts';
import { detectBrowser } from './detect-browser.ts';

/** Trades the code for a token, and asks for a snapshot of every bookmark. */
export async function connectBrowser({ code, name }: { code: string; name: string }, outbox: Outbox): Promise<void> {
  const { deviceId, token } = await pairBrowser({
    code,
    name,
    browser: detectBrowser(),
    extensionVersion: chrome.runtime.getManifest().version,
  });

  // To the server this is a new device, so nothing from an earlier pairing counts.
  await forgetSyncState(outbox);

  await storedSnapshotRequest.set(true);

  // Last, because it's what starts the sync.
  await storedPairing.set({ status: 'paired', deviceId, token });
}

/** Stops syncing. The server only learns of it in the web app, where the browser can be disconnected. */
export async function disconnectBrowser(outbox: Outbox): Promise<void> {
  await storedPairing.clear();

  await forgetSyncState(outbox);
}

async function forgetSyncState(outbox: Outbox): Promise<void> {
  await outbox.clear();

  await Promise.all([storedOpCursor.clear(), storedSnapshotRequest.clear(), storedSyncStatus.clear()]);
}
