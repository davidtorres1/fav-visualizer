import { keepLiveSocket } from '@fav/shared/live-socket';
import { storedPairing } from '../storage/pairing.ts';
import { fetchWsTicket } from './client.ts';

/** Nudges this close together cause one pull. */
const NUDGE_DELAY_MS = 100;

/**
 * Keeps a WebSocket open while this browser is paired, so that changes from the
 * app arrive at once (TD §3.1 "Live push"). Without it the alarm still fetches
 * them. Call it while the worker starts.
 */
export function startLiveConnection({ onOpsAvailable }: { onOpsAvailable: () => void }) {
  let nudgeTimer: ReturnType<typeof setTimeout> | undefined;

  const noteNudge = () => {
    nudgeTimer ??= setTimeout(() => {
      nudgeTimer = undefined;

      onOpsAvailable();
    }, NUDGE_DELAY_MS);
  };

  const liveSocket = keepLiveSocket({
    apiOrigin: import.meta.env.WXT_API_ORIGIN,
    fetchTicket: async () =>
      (await storedPairing.get()).status === 'paired' ? (await fetchWsTicket()).ticket : null,
    onOpen: noteNudge,
    onMessage: (serverMessage) => {
      if (serverMessage.type === 'ops_available') {
        noteNudge();
      }
    },
  });

  // Paired, disconnected, or refused by the server.
  chrome.storage.onChanged.addListener((storageChanges, areaName) => {
    if (areaName === 'local' && storedPairing.storageKey in storageChanges) {
      liveSocket.reconnect();
    }
  });
}
