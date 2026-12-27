import { Type, type Static } from 'typebox';
import { Uuid } from '../common.ts';

/** On one bookmark, those of the user included. */
export const MAX_TAGS_PER_BOOKMARK = 3;

/** As typed. The server gives it its one spelling (`normalizeTagName`). */
export const TypedTagName = Type.String({ minLength: 1, maxLength: 100 });
export type TypedTagName = Static<typeof TypedTagName>;

/** A tag of the vocabulary. */
export const Tag = Type.Object(
  {
    id: Uuid,
    name: Type.String(),
    /** How many active bookmarks have it. */
    count: Type.Integer({ minimum: 0 }),
    createdBy: Type.Enum(['llm', 'user']),
    /** Other names for it, which new bookmarks get this tag for. */
    aliases: Type.Array(Type.String()),
    /** Deleted, and kept only so that it isn't created again. */
    blocked: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type Tag = Static<typeof Tag>;

/** `GET /v1/tags`. */
export const TagList = Type.Object({ items: Type.Array(Tag) }, { additionalProperties: false });
export type TagList = Static<typeof TagList>;

/** `PATCH /v1/tags/:id`. */
export const RenameTagRequest = Type.Object({ name: TypedTagName }, { additionalProperties: false });
export type RenameTagRequest = Static<typeof RenameTagRequest>;

/** `POST /v1/tags/:id/merge`. */
export const MergeTagRequest = Type.Object({ intoTagId: Uuid }, { additionalProperties: false });
export type MergeTagRequest = Static<typeof MergeTagRequest>;

/** The query of `DELETE /v1/tags/:id`. */
export const DeleteTagQuery = Type.Object(
  { block: Type.Optional(Type.Boolean({ default: false })) },
  { additionalProperties: false },
);
export type DeleteTagQuery = Static<typeof DeleteTagQuery>;

/** `PUT /v1/bookmarks/:id/tags`. More than the limit gets its own error code from the service. */
export const SetTagsRequest = Type.Object(
  { tags: Type.Array(TypedTagName, { maxItems: 50 }) },
  { additionalProperties: false },
);
export type SetTagsRequest = Static<typeof SetTagsRequest>;
