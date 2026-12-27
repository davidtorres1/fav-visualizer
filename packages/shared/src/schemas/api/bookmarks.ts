import { Type, type Static } from 'typebox';
import { DateTime, PageQuery, Paginated, Title, Uuid } from '../common.ts';
import { XId, xPostFields } from '../sources/x.ts';
import { FolderPath, NodeId } from '../sync/nodes.ts';

export const BookmarkStatus = Type.Enum(['active', 'trashed']);
export type BookmarkStatus = Static<typeof BookmarkStatus>;

/** Why link checks think a bookmark is no longer worth keeping. */
export const FlaggedReason = Type.Enum(['dead', 'offsite_redirect', 'parked', 'homepage_redirect']);
export type FlaggedReason = Static<typeof FlaggedReason>;

/** A tag as shown on a bookmark. */
export const BookmarkTag = Type.Object(
  { id: Uuid, name: Type.String(), source: Type.Enum(['llm', 'user']) },
  { additionalProperties: false },
);
export type BookmarkTag = Static<typeof BookmarkTag>;

const summaryFields = {
  id: Uuid,
  // Not `HttpUrl`: what's stored was checked on its way in.
  url: Type.String(),
  title: Title,
  domain: Type.String(),
  faviconUrl: Type.Optional(Type.String()),
  imageUrl: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  tags: Type.Array(BookmarkTag),
  status: BookmarkStatus,
  lowValue: Type.Boolean(),
  /** Only while the bookmark is flagged for cleanup. */
  health: Type.Optional(
    Type.Object({ flaggedReason: FlaggedReason, since: DateTime }, { additionalProperties: false }),
  ),
  /** The sources that have a copy of it. */
  sourceIds: Type.Array(Uuid),
  createdAt: DateTime,
};

/** A bookmark in a list. */
export const BookmarkSummary = Type.Object(summaryFields, { additionalProperties: false });
export type BookmarkSummary = Static<typeof BookmarkSummary>;

/**
 * One source's copy of a bookmark. Each kind of source adds its variant, without
 * `additionalProperties: false`: in a union, the serializer fails on an extra
 * field instead of dropping it.
 */
export const Placement = Type.Union([
  Type.Object({
    sourceId: Uuid,
    sourceName: Type.String(),
    kind: Type.Literal('browser'),
    nodeId: NodeId,
    folderPath: FolderPath,
    url: Type.String(),
    title: Title,
  }),
  Type.Object({
    sourceId: Uuid,
    sourceName: Type.String(),
    kind: Type.Literal('x'),
    postId: XId,
    url: Type.String(),
    ...xPostFields,
  }),
]);
export type Placement = Static<typeof Placement>;

/** Everything about one bookmark. */
export const BookmarkDetail = Type.Object(
  {
    ...summaryFields,
    placements: Type.Array(Placement),
    content: Type.Optional(
      Type.Object(
        {
          fetchedAt: DateTime,
          /** Absent when there's no text to read, as in a PDF. */
          excerpt: Type.Optional(Type.String()),
          blocked: Type.Boolean(),
          fetchError: Type.Optional(Type.String()),
        },
        { additionalProperties: false },
      ),
    ),
    linkHealth: Type.Optional(
      Type.Object(
        {
          lastOutcome: Type.String(),
          lastCheckedAt: DateTime,
          consecutiveFailures: Type.Integer({ minimum: 0 }),
          nextCheckAt: DateTime,
        },
        { additionalProperties: false },
      ),
    ),
    tagging: Type.Object(
      {
        status: Type.Enum(['pending', 'done', 'failed']),
        error: Type.Optional(Type.String()),
        taggedAt: Type.Optional(DateTime),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
export type BookmarkDetail = Static<typeof BookmarkDetail>;

/** The query of `GET /v1/bookmarks`. All filters must match. */
export const BookmarkListQuery = Type.Object(
  {
    ...PageQuery.properties,
    q: Type.Optional(Type.String({ maxLength: 500 })),
    /** Tag ids, one `tag=` each. Any of them is enough. */
    tag: Type.Optional(Type.Array(Uuid, { maxItems: 50 })),
    domain: Type.Optional(Type.String({ minLength: 1, maxLength: 253 })),
    sourceId: Type.Optional(Uuid),
    /** A folder path from the root down, one `folder=` per name, since names can contain any separator. */
    folder: Type.Optional(Type.Array(Type.String({ maxLength: 1000 }), { minItems: 1, maxItems: 100 })),
    status: Type.Optional(Type.Enum(['active', 'trashed'], { default: 'active' })),
    flag: Type.Optional(Type.Enum(['dead', 'low_value', 'untagged'])),
    /** By default, `relevance` with a `q` and `created` without. */
    sort: Type.Optional(Type.Enum(['relevance', 'created', 'title'])),
  },
  { additionalProperties: false },
);
export type BookmarkListQuery = Static<typeof BookmarkListQuery>;

export const BookmarkPage = Paginated(BookmarkSummary);
export type BookmarkPage = Static<typeof BookmarkPage>;

/** Characters that show nothing: spaces, controls, joiners, direction marks and fillers. */
const INVISIBLE_CHARACTERS =
  '\\s\\u0000-\\u001F\\u007F-\\u009F\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F' +
  '\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\u2800\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0';

/** A title someone typed. At least one character has to show. */
export const TypedTitle = Type.String({ maxLength: 1000, pattern: `[^${INVISIBLE_CHARACTERS}]` });
export type TypedTitle = Static<typeof TypedTitle>;

/** `POST /v1/bookmarks`. */
export const CreateBookmarkRequest = Type.Object(
  {
    // Not `HttpUrl`, which refuses typed addresses that browsers accept, such as
    // those with accents. The service checks it, for `INVALID_URL`.
    url: Type.String({ minLength: 1, maxLength: 4096 }),
    /** By default, the URL. */
    title: Type.Optional(TypedTitle),
    tags: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { maxItems: 50 })),
  },
  { additionalProperties: false },
);
export type CreateBookmarkRequest = Static<typeof CreateBookmarkRequest>;

/** `PATCH /v1/bookmarks/:id`. What isn't there stays as it is. */
export const UpdateBookmarkRequest = Type.Object(
  {
    title: Type.Optional(TypedTitle),
    /** Whether the user is no longer interested, and wants to review it for deletion. */
    lowValue: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false, minProperties: 1 },
);
export type UpdateBookmarkRequest = Static<typeof UpdateBookmarkRequest>;

/** `POST /v1/bookmarks/bulk-delete`. */
export const BulkDeleteRequest = Type.Object(
  { ids: Type.Array(Uuid, { minItems: 1, maxItems: 500 }) },
  { additionalProperties: false },
);
export type BulkDeleteRequest = Static<typeof BulkDeleteRequest>;

/** How many went to the trash. Those already there, or that don't exist, don't count. */
export const BulkDeleteResponse = Type.Object(
  { trashed: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);
export type BulkDeleteResponse = Static<typeof BulkDeleteResponse>;

/** `DELETE /v1/trash`. */
export const EmptyTrashResponse = Type.Object(
  { deleted: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);
export type EmptyTrashResponse = Static<typeof EmptyTrashResponse>;
