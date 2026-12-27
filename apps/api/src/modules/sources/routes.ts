import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { IdParams, SourceList, SourceSyncBatch, SourceSyncResponse } from '@fav/shared';
import { Type } from 'typebox';
import type { SourcesService } from './service.ts';

/** 200 long posts with all their links come to more than Fastify's default of 1 MB. */
const BATCH_BODY_LIMIT = 32 * 1024 * 1024;

export const sourcesRoutes: FastifyPluginAsyncTypebox<{ sourcesService: SourcesService }> = async (
  app,
  { sourcesService },
) => {
  app.get(
    '/v1/sources',
    { config: { auth: 'session' }, schema: { response: { 200: SourceList } } },
    async () => ({ items: await sourcesService.list() }),
  );

  app.delete(
    '/v1/sources/:id',
    { config: { auth: 'session' }, schema: { params: IdParams, response: { 204: Type.Null() } } },
    async (request, reply) => {
      await sourcesService.remove(request.params.id);

      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/sources/sync',
    {
      config: { auth: 'device' },
      bodyLimit: BATCH_BODY_LIMIT,
      schema: { body: SourceSyncBatch, response: { 200: SourceSyncResponse } },
    },
    async (request) => sourcesService.ingestBatch(request.body),
  );
};
