import { Type, type Static } from 'typebox';
import { DateTime, PageQuery, Uuid } from '../common.ts';
import { BookmarkSummary, FlaggedReason } from './bookmarks.ts';

/** Why a bookmark waits for a review: its link, or the user's own mark. */
export const CleanupReason = Type.Enum([...FlaggedReason.enum, 'low_value']);
export type CleanupReason = Static<typeof CleanupReason>;

/** The query of `GET /v1/cleanup`. */
export const CleanupQuery = Type.Object(
  { ...PageQuery.properties, reason: Type.Optional(CleanupReason) },
  { additionalProperties: false },
);
export type CleanupQuery = Static<typeof CleanupQuery>;

export const CleanupItem = Type.Object(
  {
    bookmark: BookmarkSummary,
    /** The link's, if there are both. */
    reason: CleanupReason,
    /** The first failure, or when the user marked it. */
    since: DateTime,
    /** What the last link check found, if there was one. */
    lastOutcome: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type CleanupItem = Static<typeof CleanupItem>;

const itemCount = Type.Integer({ minimum: 0 });

export const CleanupPage = Type.Object(
  {
    items: Type.Array(CleanupItem),
    nextCursor: Type.Union([Type.String(), Type.Null()]),
    /** How many there are of each reason, whatever the query asks for. */
    counts: Type.Object(
      {
        dead: itemCount,
        offsite_redirect: itemCount,
        parked: itemCount,
        homepage_redirect: itemCount,
        low_value: itemCount,
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
export type CleanupPage = Static<typeof CleanupPage>;

/** `POST /v1/cleanup/approve` and `/dismiss`. */
export const CleanupRequest = Type.Object(
  { ids: Type.Array(Uuid, { minItems: 1, maxItems: 500 }) },
  { additionalProperties: false },
);
export type CleanupRequest = Static<typeof CleanupRequest>;

/** Those that left the queue meanwhile, because their link works again for example, stay and don't count. */
export const ApproveCleanupResponse = Type.Object({ trashed: itemCount }, { additionalProperties: false });
export type ApproveCleanupResponse = Static<typeof ApproveCleanupResponse>;

export const DismissCleanupResponse = Type.Object({ dismissed: itemCount }, { additionalProperties: false });
export type DismissCleanupResponse = Static<typeof DismissCleanupResponse>;
