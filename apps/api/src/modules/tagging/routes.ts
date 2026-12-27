import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { RetagRequest, RetagResponse, TaggingStatus } from '@fav/shared';
import type { TaggingService } from './service.ts';

export const taggingRoutes: FastifyPluginAsyncTypebox<{ taggingService: TaggingService }> = async (
  app,
  { taggingService },
) => {
  app.post(
    '/v1/bookmarks/retag',
    { config: { auth: 'session' }, schema: { body: RetagRequest, response: { 202: RetagResponse } } },
    async (request, reply) => reply.code(202).send({ queued: await taggingService.retag(request.body.ids) }),
  );

  app.get(
    '/v1/tagging/status',
    { config: { auth: 'session' }, schema: { response: { 200: TaggingStatus } } },
    async () => taggingService.readStatus(),
  );
};
