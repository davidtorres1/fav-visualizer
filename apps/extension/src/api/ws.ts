import { ServerMessage, type ClientMessage } from '@fav/shared';
import { Value } from 'typebox/value';
import { storedPairing } from '../storage/pairing.ts';
import { fetchWsTicket } from './client.ts';

/** Chrome stops the worker after 30 s without any traffic. */
const PING_EVERY_MS = 20_000;

const FIRST_RETRY_MS = 1_000;

const LONGEST_RETRY_MS = 30_000;

/** Nudges this close together cause one pull. */
const NUDGE_DELAY_MS = 100;

/**
 * Keeps a WebSocket open while this browser is paired, so that changes from the
 * app arrive at once (TD §3.1 "Live push"). Without it the alarm still fetches
 * them. Call it while the worker starts.
 */
export function startLiveConnection({ onOpsAvailable }: { onOpsAvailable: () => void }) {
  let closeCurrent = () => {};

  let failedAttempts = 0;

  let nudgeTimer: ReturnType<typeof setTimeout> | undefined;

  function noteNudge() {
    nudgeTimer ??= setTimeout(() => {
      nudgeTimer = undefined;

      onOpsAvailable();
    }, NUDGE_DELAY_MS);
  }

  function reconnect() {
    closeCurrent();

    closeCurrent = connectOnce({
      onNudge: noteNudge,
      // Not on opening: a server that closes at once would be asked every second.
      onProvenAlive: () => {
        failedAttempts = 0;
      },
      onLost: () => {
        const retryDelay = Math.min(FIRST_RETRY_MS * 2 ** failedAttempts, LONGEST_RETRY_MS);

        failedAttempts++;

        const retryTimer = setTimeout(reconnect, retryDelay);

        closeCurrent = () => {
          clearTimeout(retryTimer);
        };
      },
    });
  }

  // Paired, disconnected, or refused by the server.
  chrome.storage.onChanged.addListener((storageChanges, areaName) => {
    if (areaName === 'local' && storedPairing.storageKey in storageChanges) {
      failedAttempts = 0;

      reconnect();
    }
  });

  reconnect();
}

interface ConnectionHandlers {
  onNudge: () => void;
  onProvenAlive: () => void;
  /** Called at most once, and never after closing it from here. */
  onLost: () => void;
}

/** One attempt, and the socket it leads to. Does nothing while unpaired. Returns what ends it. */
function connectOnce({ onNudge, onProvenAlive, onLost }: ConnectionHandlers): () => void {
  let isOver = false;

  let socket: WebSocket | undefined;

  let pingTimer: ReturnType<typeof setInterval> | undefined;

  const end = () => {
    isOver = true;

    clearInterval(pingTimer);

    socket?.close();
  };

  const lose = () => {
    if (!isOver) {
      end();

      onLost();
    }
  };

  const openSocket = (ticket: string) => {
    const newSocket = new WebSocket(toSocketUrl(ticket));

    socket = newSocket;

    let hasHeardAnything = false;

    newSocket.addEventListener('open', () => {
      hasHeardAnything = true;

      // What came up before this moment isn't announced again.
      if (!isOver) {
        onNudge();
      }
    });

    newSocket.addEventListener('message', ({ data: messageText }: MessageEvent<unknown>) => {
      hasHeardAnything = true;

      const serverMessage = isOver ? null : readServerMessage(messageText);

      if (serverMessage?.type === 'pong') {
        onProvenAlive();
      }

      if (serverMessage?.type === 'ops_available') {
        onNudge();
      }
    });

    newSocket.addEventListener('close', lose);

    // A connection that broke silently, as after sleep, would take minutes to close.
    pingTimer = setInterval(() => {
      if (!hasHeardAnything) {
        lose();

        return;
      }

      hasHeardAnything = false;

      newSocket.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage));
    }, PING_EVERY_MS);
  };

  const connect = async () => {
    if ((await storedPairing.get()).status !== 'paired') {
      return;
    }

    const { ticket } = await fetchWsTicket();

    if (!isOver) {
      openSocket(ticket);
    }
  };

  connect().catch(lose);

  return end;
}

function toSocketUrl(ticket: string): string {
  const socketUrl = new URL('/v1/ws', import.meta.env.WXT_API_ORIGIN);

  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';

  socketUrl.searchParams.set('ticket', ticket);

  return socketUrl.href;
}

/** Null for one this version doesn't know: the server may be newer. */
function readServerMessage(messageText: unknown): ServerMessage | null {
  try {
    const parsedMessage: unknown = JSON.parse(String(messageText));

    return Value.Check(ServerMessage, parsedMessage) ? parsedMessage : null;
  } catch {
    return null;
  }
}
