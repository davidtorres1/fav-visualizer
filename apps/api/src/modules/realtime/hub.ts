import { ClientMessage, type ServerMessage } from '@fav/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Value } from 'typebox/value';
import type { WebSocket } from 'ws';
import type { DbPool } from '../../db/client.ts';
import { REALTIME_CHANNEL, type RealtimeEvent } from './notifier.ts';
import type { Caller } from './tickets.ts';

/** Clients ping every 20 s. After three missed ones, nobody is there. */
const SILENT_SOCKET_MS = 70_000;

const SWEEP_EVERY_MS = 30_000;

const LISTEN_RETRY_MS = 5_000;

/** WebSocket close code: the server's rules don't allow this. */
const POLICY_VIOLATION = 1008;

interface OpenSocket {
  caller: Caller;
  lastMessageAt: number;
}

export type Hub = ReturnType<typeof createHub>;

/** The sockets of this process. Forwards to them what any process announces (TD §3 "realtime"). */
export function createHub({ db, logger }: { db: DbPool; logger: FastifyBaseLogger }) {
  const openSockets = new Map<WebSocket, OpenSocket>();

  let sweepTimer: NodeJS.Timeout | undefined;

  let retryTimer: NodeJS.Timeout | undefined;

  let isStopped = false;

  let hasListenedBefore = false;

  function sendTo(isRecipient: (caller: Caller) => boolean, ...serverMessages: ServerMessage[]) {
    for (const [socket, { caller }] of openSockets) {
      if (isRecipient(caller)) {
        for (const serverMessage of serverMessages) {
          socket.send(JSON.stringify(serverMessage));
        }
      }
    }
  }

  function closeWhere(isLeaving: (caller: Caller) => boolean, closeReason: string) {
    for (const [socket, { caller }] of openSockets) {
      if (isLeaving(caller)) {
        socket.close(POLICY_VIOLATION, closeReason);
      }
    }
  }

  function forward(realtimeEvent: RealtimeEvent) {
    switch (realtimeEvent.type) {
      case 'ops_available': {
        const deviceIds = new Set(realtimeEvent.deviceIds);

        sendTo((caller) => caller.type === 'device' && deviceIds.has(caller.deviceId), { type: 'ops_available' });

        break;
      }
      case 'bookmarks_changed':
      case 'devices_changed':
        sendTo(isWebSession, realtimeEvent);

        break;
      case 'device_revoked':
        closeWhere(
          (caller) => caller.type === 'device' && caller.deviceId === realtimeEvent.deviceId,
          'This browser was disconnected',
        );

        break;
      case 'session_ended':
        closeWhere(
          (caller) => caller.type === 'session' && caller.sessionHash.toString('hex') === realtimeEvent.sessionHash,
          'Logged out',
        );

        break;
    }
  }

  function handlePayload(payload: string) {
    try {
      forward(JSON.parse(payload) as RealtimeEvent);
    } catch (forwardError) {
      logger.error({ err: forwardError }, 'a realtime event could not be forwarded');
    }
  }

  /** Also after a lost connection to the database, when events may have been missed. */
  function handleListening() {
    if (hasListenedBefore) {
      sendTo((caller) => caller.type === 'device', { type: 'ops_available' });
      sendTo(isWebSession, { type: 'bookmarks_changed', ids: [] }, { type: 'devices_changed' });
    }

    hasListenedBefore = true;
  }

  async function listen(): Promise<void> {
    try {
      // After this, postgres.js reconnects by itself.
      await db.listen(REALTIME_CHANNEL, handlePayload, handleListening, (listenError) => {
        logger.warn({ err: listenError }, 'realtime events are paused until the database is back');
      });
    } catch (listenError) {
      if (isStopped) {
        return;
      }

      logger.warn({ err: listenError }, 'realtime events are off; trying again soon');

      hasListenedBefore = true;

      retryTimer = setTimeout(() => void listen(), LISTEN_RETRY_MS);

      retryTimer.unref();
    }
  }

  return {
    /** Never rejects: without realtime, clients still fetch changes on their own. */
    async start() {
      sweepTimer = setInterval(() => {
        for (const [socket, { lastMessageAt }] of openSockets) {
          if (Date.now() - lastMessageAt > SILENT_SOCKET_MS) {
            socket.terminate();
          }
        }
      }, SWEEP_EVERY_MS);

      sweepTimer.unref();

      await listen();
    },

    stop() {
      isStopped = true;

      clearInterval(sweepTimer);

      clearTimeout(retryTimer);
    },

    add(socket: WebSocket, caller: Caller) {
      const openSocket: OpenSocket = { caller, lastMessageAt: Date.now() };

      openSockets.set(socket, openSocket);

      socket.on('close', () => {
        openSockets.delete(socket);
      });

      socket.on('message', (rawMessage: Buffer, isBinary: boolean) => {
        openSocket.lastMessageAt = Date.now();

        if (isBinary || !isClientMessage(rawMessage.toString())) {
          socket.close(POLICY_VIOLATION, 'Not a message this server knows');

          return;
        }

        socket.send(JSON.stringify({ type: 'pong' } satisfies ServerMessage));
      });
    },
  };
}

const isWebSession = (caller: Caller) => caller.type === 'session';

/** There is only one kind so far: a ping. */
function isClientMessage(messageText: string): boolean {
  try {
    return Value.Check(ClientMessage, JSON.parse(messageText));
  } catch {
    return false;
  }
}
