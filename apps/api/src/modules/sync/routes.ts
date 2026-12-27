import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { EventsRequest, EventsResponse } from '@fav/shared';
import type { SyncService } from './service.ts';

// Usually well under Fastify's default of 1 MB, but long URLs, titles and deep
// folders add up, and a batch that never fits would block its browser's sync.
const SYNC_BODY_LIMIT = 32 * 1024 * 1024;

export const syncRoutes: FastifyPluginAsyncTypebox<{ syncService: SyncService }> = async (app, { syncService }) => {
  app.post(
    '/v1/sync/events',
    {
      config: { auth: 'device' },
      bodyLimit: SYNC_BODY_LIMIT,
      schema: { body: EventsRequest, response: { 200: EventsResponse } },
    },
    async (request) => syncService.ingestEvents(request.deviceId, request.body.events),
  );
};
