import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  AckRequest,
  EventsRequest,
  EventsResponse,
  OpsQuery,
  OpsResponse,
  SnapshotDoneResponse,
  SnapshotPartResponse,
  SnapshotRequest,
} from '@fav/shared';
import { Type } from 'typebox';
import type { OpsService } from './ops-service.ts';
import type { SyncService } from './service.ts';
import type { SnapshotService } from './snapshot.ts';

// Usually well under Fastify's default of 1 MB, but long URLs, titles and deep
// folders add up, and a request that never fits would block its browser's sync.
const SYNC_BODY_LIMIT = 32 * 1024 * 1024;

export interface SyncRoutesOptions {
  syncService: SyncService;
  snapshotService: SnapshotService;
  opsService: OpsService;
}

export const syncRoutes: FastifyPluginAsyncTypebox<SyncRoutesOptions> = async (
  app,
  { syncService, snapshotService, opsService },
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

  app.get(
    '/v1/sync/ops',
    { config: { auth: 'device' }, schema: { querystring: OpsQuery, response: { 200: OpsResponse } } },
    async (request) => {
      const { after = 0, limit = 100 } = request.query;

      return opsService.listPending(request.deviceId, { after, limit });
    },
  );

  app.post(
    '/v1/sync/ops/ack',
    {
      config: { auth: 'device' },
      bodyLimit: SYNC_BODY_LIMIT,
      schema: { body: AckRequest, response: { 204: Type.Null() } },
    },
    async (request, reply) => {
      const { foreignOpIds } = await opsService.ack(request.deviceId, request.body.results);

      if (foreignOpIds.length > 0) {
        request.log.warn({ foreignOpIds }, 'a device acked ops that are not its own');
      }

      return reply.code(204).send(null);
    },
  );
};
