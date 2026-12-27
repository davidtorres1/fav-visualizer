import fastifyWebsocket from '@fastify/websocket';
import fp from 'fastify-plugin';
import type { Hub } from '../modules/realtime/hub.ts';

/** Far more than any message a client has to send. */
const MAX_MESSAGE_BYTES = 1_024;

/** WebSocket support, and the hub's life together with the app's. */
export const realtimePlugin = fp<{ hub: Hub }>(
  async (app, { hub }) => {
    await app.register(fastifyWebsocket, { options: { maxPayload: MAX_MESSAGE_BYTES } });

    app.addHook('onClose', (_app, done) => {
      hub.stop();

      done();
    });

    await hub.start();
  },
  { name: 'realtime' },
);
