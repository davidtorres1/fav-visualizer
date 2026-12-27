import fastifyWebsocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Hub } from '../modules/realtime/hub.ts';

/** Far more than any message a client has to send. */
const MAX_MESSAGE_BYTES = 1_024;

const GOING_AWAY = 1001;

/** How long clients get to answer the goodbye. */
const GOODBYE_MS = 1_000;

/** Without the deadline, a sleeping laptop would hold up every shutdown. */
function closeSockets(this: FastifyInstance, done: () => void) {
  const { clients } = this.websocketServer;

  for (const socket of clients) {
    socket.close(GOING_AWAY, 'The server is restarting');
  }

  const goodbyeTimer = setTimeout(() => {
    for (const socket of clients) {
      socket.terminate();
    }
  }, GOODBYE_MS);

  this.websocketServer.close(() => {
    clearTimeout(goodbyeTimer);

    done();
  });
}

/** WebSocket support, and the hub's life together with the app's. */
export const realtimePlugin = fp<{ hub: Hub }>(
  async (app, { hub }) => {
    await app.register(fastifyWebsocket, { options: { maxPayload: MAX_MESSAGE_BYTES }, preClose: closeSockets });

    app.addHook('onClose', (_app, done) => {
      hub.stop();

      done();
    });

    await hub.start();
  },
  { name: 'realtime' },
);
