import { defineBackground } from 'wxt/utils/define-background';
import { startLiveConnection } from './api/ws.ts';
import { onPopupRequest } from './messages.ts';
import { createConnectAttempts } from './pairing/connect-attempt.ts';
import { connectBrowser, disconnectBrowser } from './pairing/connection.ts';
import { createBatchQueue } from './sources/batch-queue.ts';
import { createSourceRuns } from './sources/source-runs.ts';
import { createOutbox } from './storage/outbox.ts';
import { requestSnapshot } from './storage/snapshot-request.ts';
import { startAlarms } from './sync/alarms.ts';
import { createEchoGuard } from './sync/echo-guard.ts';
import { collectBookmarkEvents } from './sync/event-collector.ts';
import { createSyncEngine } from './sync/sync-engine.ts';

// Listeners go here, at the top level of `main`: Chrome restarts the worker for
// an event and only delivers it to listeners registered right away.
export default defineBackground(() => {
  // Keeps the token away from scripts the extension may run in web pages.
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

  const outbox = createOutbox();

  const batchQueue = createBatchQueue();

  const connectAttempts = createConnectAttempts();

  const echoGuard = createEchoGuard();

  const whenCollected = collectBookmarkEvents({
    outbox,
    echoGuard,
    onStored: () => void syncEngine.syncNewEvents(),
  });

  const syncEngine = createSyncEngine({ outbox, batchQueue, echoGuard, whenCollected });

  const sourceRuns = createSourceRuns({ batchQueue, onStored: () => void syncEngine.sync() });

  const sendNewSnapshot = async () => {
    await requestSnapshot().catch((storageError: unknown) => {
      console.warn('A snapshot could not be asked for; the next daily one makes up for it.', storageError);
    });

    await syncEngine.sync();
  };

  onPopupRequest(async (popupRequest) => {
    if (popupRequest.type === 'disconnect') {
      await disconnectBrowser({ outbox, batchQueue, sourceRuns, syncEngine });

      return;
    }

    if (popupRequest.type === 'sync-source') {
      await sourceRuns.start(popupRequest.kind, popupRequest.mode);

      return;
    }

    await connectAttempts.run(() => connectBrowser(popupRequest, { outbox, batchQueue, sourceRuns, syncEngine }));

    // The popup shows the connection without waiting for the first snapshot.
    void syncEngine.sync();
  });

  startAlarms({ onSync: () => syncEngine.sync(), onDailySnapshot: sendNewSnapshot });

  startLiveConnection({ onOpsAvailable: () => void syncEngine.sync() });

  chrome.permissions.onRemoved.addListener(({ origins = [] }) => void sourceRuns.stopIfForbidden(origins));

  chrome.bookmarks.onImportEnded.addListener(() => void sendNewSnapshot());
});
