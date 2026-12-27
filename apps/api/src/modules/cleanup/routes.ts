import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  ApproveCleanupResponse,
  CleanupPage,
  CleanupQuery,
  CleanupRequest,
  DismissCleanupResponse,
} from '@fav/shared';
import type { CleanupService } from './service.ts';

export const cleanupRoutes: FastifyPluginAsyncTypebox<{ cleanupService: CleanupService }> = async (
  app,
  { cleanupService },
) => {
  app.get(
    '/v1/cleanup',
    { config: { auth: 'session' }, schema: { querystring: CleanupQuery, response: { 200: CleanupPage } } },
    async (request) => cleanupService.list(request.query),
  );

  app.post(
    '/v1/cleanup/approve',
    { config: { auth: 'session' }, schema: { body: CleanupRequest, response: { 200: ApproveCleanupResponse } } },
    async (request) => ({ trashed: await cleanupService.approve(request.body.ids) }),
  );

  app.post(
    '/v1/cleanup/dismiss',
    { config: { auth: 'session' }, schema: { body: CleanupRequest, response: { 200: DismissCleanupResponse } } },
    async (request) => ({ dismissed: await cleanupService.dismiss(request.body.ids) }),
  );
};
