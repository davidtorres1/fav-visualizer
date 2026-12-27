import { ClientMessage, type ServerMessage } from '@fav/shared';
import type { FastifyBaseLogger } from 'fastify';
import { setTimeout as sleepMs } from 'node:timers/promises';
import { Value } from 'typebox/value';
import type { WebSocket } from 'ws';
import type { DbPool } from '../../db/client.ts';
import type { AuthService } from '../auth/service.ts';
import type { DevicesService } from '../devices/service.ts';
import { REALTIME_CHANNEL, type RealtimeEvent } from './notifier.ts';
import type { Caller } from './tickets.ts';

/** A client that never reads would otherwise fill the memory with what waits for it. */
const MAX_UNREAD_BYTES = 1_048_576;

/** How long the app's start waits for the database. */
const START_PATIENCE_MS = 3_000;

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

export interface HubDeps {
  db: DbPool;
  logger: FastifyBaseLogger;
  authService: Pick<AuthService, 'listActiveSessions'>;
  devicesService: Pick<DevicesService, 'listConnected'>;
}

/** The sockets of this process. Forwards to them what any process announces (TD §3 "realtime"). */
export function createHub({ db, logger, authService, devicesService }: HubDeps) {
  const openSockets = new Map<WebSocket, OpenSocket>();

  let sweepTimer: NodeJS.Timeout | undefined;

  let retryTimer: NodeJS.Timeout | undefined;

  let isStopped = false;

  let hasListenedBefore = false;

  function sendTo(isRecipient: (caller: Caller) => boolean, ...serverMessages: ServerMessage[]) {
    for (const [socket, { caller }] of openSockets) {
      if (isRecipient(caller)) {
        for (const serverMessage of serverMessages) {
          send(socket, serverMessage);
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

  /**
   * Closes the sockets of browsers and logins that ended without this process
   * hearing about it: while it couldn't listen, while the socket was being
   * opened, or because the login expired.
   */
  async function closeEnded(checkedSockets = [...openSockets.keys()]) {
    const callers = checkedSockets.flatMap((socket) => openSockets.get(socket)?.caller ?? []);

    if (callers.length === 0) {
      return;
    }

    try {
      const [activeSessions, connectedDeviceIds] = await Promise.all([
        authService.listActiveSessions(callers.flatMap((caller) => (caller.type === 'session' ? caller.sessionHash : []))),
        devicesService.listConnected(callers.flatMap((caller) => (caller.type === 'device' ? caller.deviceId : []))),
      ]);

      const allowedKeys = new Set([
        ...connectedDeviceIds,
        ...activeSessions.map((sessionHash) => sessionHash.toString('hex')),
      ]);

      for (const socket of checkedSockets) {
        const caller = openSockets.get(socket)?.caller;

        if (caller && !allowedKeys.has(toCallerKey(caller))) {
          socket.close(POLICY_VIOLATION, 'No longer connected or logged in');
        }
      }
    } catch (checkError) {
      logger.warn({ err: checkError }, 'open sockets could not be checked; trying again soon');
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
      case 'tagging_progress':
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
      void closeEnded();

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

        void closeEnded();
      }, SWEEP_EVERY_MS);

      sweepTimer.unref();

      // A database that accepts connections but doesn't answer must not hold up the start.
      const isListening = await Promise.race([
        listen().then(() => true),
        sleepMs(START_PATIENCE_MS, false, { ref: false }),
      ]);

      if (!isListening) {
        logger.warn('realtime events are off until the database answers');

        // Once it does, clients that connected meanwhile have to look again.
        hasListenedBefore = true;
      }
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

        send(socket, { type: 'pong' });
      });

      void closeEnded([socket]);
    },
  };
}

function send(socket: WebSocket, serverMessage: ServerMessage) {
  if (socket.bufferedAmount > MAX_UNREAD_BYTES) {
    socket.terminate();

    return;
  }

  socket.send(JSON.stringify(serverMessage));
}

const toCallerKey = (caller: Caller) =>
  caller.type === 'device' ? caller.deviceId : caller.sessionHash.toString('hex');

const isWebSession = (caller: Caller) => caller.type === 'session';

/** There is only one kind so far: a ping. */
function isClientMessage(messageText: string): boolean {
  try {
    return Value.Check(ClientMessage, JSON.parse(messageText));
  } catch {
    return false;
  }
}
