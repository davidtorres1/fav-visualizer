import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  BookmarkDetail,
  BookmarkListQuery,
  BookmarkPage,
  BulkDeleteRequest,
  BulkDeleteResponse,
  CreateBookmarkRequest,
  EmptyTrashResponse,
  FolderTrees,
  IdParams,
  UpdateBookmarkRequest,
} from '@fav/shared';
import { Type } from 'typebox';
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

  app.post(
    '/v1/bookmarks',
    { config: { auth: 'session' }, schema: { body: CreateBookmarkRequest, response: { 201: BookmarkDetail } } },
    async (request, reply) => reply.code(201).send(await bookmarksService.createOne(request.body)),
  );

  app.patch(
    '/v1/bookmarks/:id',
    {
      config: { auth: 'session' },
      schema: { params: IdParams, body: UpdateBookmarkRequest, response: { 200: BookmarkDetail } },
    },
    async (request) => bookmarksService.editTitle(request.params.id, request.body.title),
  );

  app.delete(
    '/v1/bookmarks/:id',
    { config: { auth: 'session' }, schema: { params: IdParams, response: { 204: Type.Null() } } },
    async (request, reply) => {
      await bookmarksService.deleteOne(request.params.id);

      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/bookmarks/bulk-delete',
    { config: { auth: 'session' }, schema: { body: BulkDeleteRequest, response: { 200: BulkDeleteResponse } } },
    async (request) => ({ trashed: await bookmarksService.deleteMany(request.body.ids) }),
  );

  app.post(
    '/v1/bookmarks/:id/restore',
    { config: { auth: 'session' }, schema: { params: IdParams, response: { 200: BookmarkDetail } } },
    async (request) => bookmarksService.restoreOne(request.params.id),
  );

  app.delete(
    '/v1/trash',
    { config: { auth: 'session' }, schema: { response: { 200: EmptyTrashResponse } } },
    async () => ({ deleted: await bookmarksService.emptyTrash() }),
  );

  app.get(
    '/v1/folders',
    { config: { auth: 'session' }, schema: { response: { 200: FolderTrees } } },
    async () => bookmarksService.listFolders(),
  );
};
