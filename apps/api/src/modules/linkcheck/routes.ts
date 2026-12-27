import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { CheckLinksRequest, CheckLinksResponse } from '@fav/shared';
import type { CheckScheduler } from './check-scheduler.ts';

export const linkcheckRoutes: FastifyPluginAsyncTypebox<{ checkScheduler: Pick<CheckScheduler, 'checkNow'> }> = async (
  app,
  { checkScheduler },
) => {
  app.post(
    '/v1/bookmarks/check',
    { config: { auth: 'session' }, schema: { body: CheckLinksRequest, response: { 202: CheckLinksResponse } } },
    async (request, reply) => reply.code(202).send({ queued: await checkScheduler.checkNow(request.body.ids) }),
  );
};
