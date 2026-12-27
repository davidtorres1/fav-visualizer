import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { BookmarkDetail, BookmarkListQuery, BookmarkPage, FolderTrees, IdParams } from '@fav/shared';
import type { BookmarksService } from './service.ts';

export const bookmarksRoutes: FastifyPluginAsyncTypebox<{ bookmarksService: BookmarksService }> = async (
  app,
  { bookmarksService },
) => {
  app.get(
    '/v1/bookmarks',
    { config: { auth: 'session' }, schema: { querystring: BookmarkListQuery, response: { 200: BookmarkPage } } },
    async (request) => bookmarksService.list(request.query),
  );

  app.get(
    '/v1/bookmarks/:id',
    { config: { auth: 'session' }, schema: { params: IdParams, response: { 200: BookmarkDetail } } },
    async (request) => bookmarksService.getDetail(request.params.id),
  );

  app.get(
    '/v1/folders',
    { config: { auth: 'session' }, schema: { response: { 200: FolderTrees } } },
    async () => bookmarksService.listFolders(),
  );
};
