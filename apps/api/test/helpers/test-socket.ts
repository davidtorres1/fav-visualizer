import { setTimeout as sleepMs } from 'node:timers/promises';
import type { ServerMessage } from '@fav/shared';
import { WebSocket } from 'ws';

/** Long enough for a message that shouldn't come to arrive anyway. */
const QUIET_MS = 150;

const LONGEST_CLOSE_MS = 5_000;

/** A client on a real socket. Rejects with the status code if the server refuses it. */
export async function openTestSocket(wsUrl: string) {
  const socket = new WebSocket(wsUrl);

  const receivedMessages: ServerMessage[] = [];

  socket.on('message', (rawMessage: Buffer) => {
    receivedMessages.push(JSON.parse(rawMessage.toString()) as ServerMessage);
  });

  let closeReport: { code: number; reason: string } | undefined;

  socket.on('close', (code, reason) => {
    closeReport = { code, reason: reason.toString() };
  });

  await new Promise<void>((resolve, reject) => {
    socket.on('open', resolve);

    socket.on('unexpected-response', (_request, response) => {
      reject(new Error(`Refused with ${response.statusCode}`));

      socket.terminate();
    });

    socket.on('error', reject);
  });

  return {
    socket,

    /** How the server closed it. Fails when it doesn't. */
    waitForClose: async () => {
      const deadline = Date.now() + LONGEST_CLOSE_MS;

      while (!closeReport) {
        if (Date.now() > deadline) {
          throw new Error('The socket is still open');
        }

        await sleepMs(20);
      }

      return closeReport;
    },

    /** What came since the last call, once nothing more comes. */
    async takeMessages(): Promise<ServerMessage[]> {
      let earlierCount: number;

      do {
        earlierCount = receivedMessages.length;

        await sleepMs(QUIET_MS);
      } while (receivedMessages.length !== earlierCount);

      return receivedMessages.splice(0);
    },
  };
}
