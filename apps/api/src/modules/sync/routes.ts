import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  EventsRequest,
  EventsResponse,
  SnapshotDoneResponse,
  SnapshotPartResponse,
  SnapshotRequest,
} from '@fav/shared';
import type { SyncService } from './service.ts';
import type { SnapshotService } from './snapshot.ts';

// Usually well under Fastify's default of 1 MB, but long URLs, titles and deep
// folders add up, and a request that never fits would block its browser's sync.
const SYNC_BODY_LIMIT = 32 * 1024 * 1024;

export interface SyncRoutesOptions {
  syncService: SyncService;
  snapshotService: SnapshotService;
}

export const syncRoutes: FastifyPluginAsyncTypebox<SyncRoutesOptions> = async (
  app,
  { syncService, snapshotService },
) => {
  app.post(
    '/v1/sync/snapshot',
    {
      config: { auth: 'device' },
      bodyLimit: SYNC_BODY_LIMIT,
      schema: { body: SnapshotRequest, response: { 200: SnapshotDoneResponse, 202: SnapshotPartResponse } },
    },
    async (request, reply) => {
      const partResult = await snapshotService.ingestPart(request.deviceId, request.body);

      return partResult.isDone ? reply.code(200).send(partResult.response) : reply.code(202).send(partResult.response);
    },
  );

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
