import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  BookmarkDetail,
  DeleteTagQuery,
  IdParams,
  MergeTagRequest,
  RenameTagRequest,
  SetTagsRequest,
  Tag,
  TagList,
} from '@fav/shared';
import { Type } from 'typebox';
import type { BookmarksService } from '../bookmarks/service.ts';
import type { TagsService } from './service.ts';

interface TagsRoutesOptions {
  tagsService: TagsService;
  bookmarksService: Pick<BookmarksService, 'getDetail'>;
}

export const tagsRoutes: FastifyPluginAsyncTypebox<TagsRoutesOptions> = async (
  app,
  { tagsService, bookmarksService },
) => {
  app.get(
    '/v1/tags',
    { config: { auth: 'session' }, schema: { response: { 200: TagList } } },
    async () => ({ items: await tagsService.list() }),
  );

  app.patch(
    '/v1/tags/:id',
    { config: { auth: 'session' }, schema: { params: IdParams, body: RenameTagRequest, response: { 200: Tag } } },
    async (request) => tagsService.rename(request.params.id, request.body.name),
  );

  app.post(
    '/v1/tags/:id/merge',
    { config: { auth: 'session' }, schema: { params: IdParams, body: MergeTagRequest, response: { 200: Tag } } },
    async (request) => tagsService.merge(request.params.id, request.body.intoTagId),
  );

  app.delete(
    '/v1/tags/:id',
    {
      config: { auth: 'session' },
      schema: { params: IdParams, querystring: DeleteTagQuery, response: { 204: Type.Null() } },
    },
    async (request, reply) => {
      await tagsService.delete(request.params.id, { isBlocking: request.query.block === true });

      return reply.code(204).send(null);
    },
  );

  app.put(
    '/v1/bookmarks/:id/tags',
    {
      config: { auth: 'session' },
      schema: { params: IdParams, body: SetTagsRequest, response: { 200: BookmarkDetail } },
    },
    async (request) => {
      await tagsService.setForBookmark(request.params.id, request.body.tags);

      return bookmarksService.getDetail(request.params.id);
    },
  );
};
