import { Value } from 'typebox/value';
import { ServerMessage, type ClientMessage } from './schemas/ws/messages.ts';

/** Chrome stops an extension's worker after 30 s without any traffic. */
const PING_EVERY_MS = 20_000;

/** How long asking for a ticket may take. */
const TICKET_PATIENCE_MS = 30_000;

const FIRST_RETRY_MS = 1_000;

const LONGEST_RETRY_MS = 30_000;

export interface LiveSocketOptions {
  /** `http(s)`, like the rest of the API. */
  apiOrigin: string;
  /** Null when there's nobody to connect as. It then waits for `reconnect`. */
  fetchTicket: () => Promise<string | null>;
  /** What was announced before this moment isn't announced again. */
  onOpen: () => void;
  onMessage: (serverMessage: ServerMessage) => void;
  /** After each failed attempt too. */
  onLost?: () => void;
}

export type LiveSocket = ReturnType<typeof keepLiveSocket>;

/**
 * Keeps a WebSocket to the API open, for the web app and the extension. After a
 * problem it tries again, waiting longer each time.
 */
export function keepLiveSocket({ onLost, ...connectionOptions }: LiveSocketOptions) {
  let endCurrent = () => {};

  let failedAttempts = 0;

  let isWaitingToRetry = false;

  function connect() {
    endCurrent();

    isWaitingToRetry = false;

    endCurrent = connectOnce({
      ...connectionOptions,
      // Not on opening: a server that closes at once would be asked every second.
      onProvenAlive: () => {
        failedAttempts = 0;
      },
      onLost: () => {
        const retryDelay = Math.min(FIRST_RETRY_MS * 2 ** failedAttempts, LONGEST_RETRY_MS);

        failedAttempts++;

        const retryTimer = setTimeout(connect, retryDelay);

        isWaitingToRetry = true;

        endCurrent = () => {
          clearTimeout(retryTimer);
        };

        onLost?.();
      },
    });
  }

  connect();

  return {
    /** Starts over, for someone else. */
    reconnect() {
      failedAttempts = 0;

      connect();
    },

    /** For when the network may just have come back. */
    retryNow() {
      if (isWaitingToRetry) {
        connect();
      }
    },

    close() {
      isWaitingToRetry = false;

      endCurrent();
    },
  };
}

interface ConnectionOptions extends Omit<LiveSocketOptions, 'onLost'> {
  onProvenAlive: () => void;
  /** Called at most once, and never after ending it from here. */
  onLost: () => void;
}

/** One attempt, and the socket it leads to. Returns what ends it. */
function connectOnce({ apiOrigin, fetchTicket, onOpen, onMessage, onProvenAlive, onLost }: ConnectionOptions) {
  let isOver = false;

  let socket: WebSocket | undefined;

  let pingTimer: ReturnType<typeof setInterval> | undefined;

  let ticketTimer: ReturnType<typeof setTimeout> | undefined;

  const end = () => {
    isOver = true;

    clearTimeout(ticketTimer);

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
    const newSocket = new WebSocket(toSocketUrl(apiOrigin, ticket));

    socket = newSocket;

    let hasHeardAnything = false;

    newSocket.addEventListener('open', () => {
      hasHeardAnything = true;

      if (!isOver) {
        onOpen();
      }
    });

    newSocket.addEventListener('message', ({ data: messageText }: { data: unknown }) => {
      hasHeardAnything = true;

      const serverMessage = isOver ? null : readServerMessage(messageText);

      if (serverMessage?.type === 'pong') {
        onProvenAlive();
      }

      if (serverMessage) {
        onMessage(serverMessage);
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
    ticketTimer = setTimeout(lose, TICKET_PATIENCE_MS);

    const ticket = await fetchTicket();

    clearTimeout(ticketTimer);

    if (ticket !== null && !isOver) {
      openSocket(ticket);
    }
  };

  connect().catch(lose);

  return end;
}

function toSocketUrl(apiOrigin: string, ticket: string): string {
  const socketUrl = new URL('/v1/ws', apiOrigin);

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
