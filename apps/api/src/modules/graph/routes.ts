import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { BookmarkPage, ClusterQuery, GraphResponse, Uuid } from '@fav/shared';
import { Type } from 'typebox';
import type { GraphService } from './service.ts';

export const graphRoutes: FastifyPluginAsyncTypebox<{ graphService: GraphService }> = async (app, { graphService }) => {
  app.get(
    '/v1/graph',
    { config: { auth: 'session' }, schema: { response: { 200: GraphResponse } } },
    async () => graphService.read(),
  );

  app.get(
    '/v1/graph/clusters/:tagId',
    {
      config: { auth: 'session' },
      schema: {
        params: Type.Object({ tagId: Uuid }),
        querystring: ClusterQuery,
        response: { 200: BookmarkPage },
      },
    },
    async (request) => graphService.listCluster(request.params.tagId, request.query),
  );
};
