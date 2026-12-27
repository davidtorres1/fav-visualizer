import { Type, type Static } from 'typebox';
import { DateTime, Uuid } from '../common.ts';

/** `POST /v1/bookmarks/retag`: let the AI choose their tags again. The user's own stay. */
export const RetagRequest = Type.Object(
  { ids: Type.Array(Uuid, { minItems: 1, maxItems: 500 }) },
  { additionalProperties: false },
);
export type RetagRequest = Static<typeof RetagRequest>;

/** Bookmarks in the trash don't count. */
export const RetagResponse = Type.Object({ queued: Type.Integer({ minimum: 0 }) }, { additionalProperties: false });
export type RetagResponse = Static<typeof RetagResponse>;

const bookmarkCount = Type.Integer({ minimum: 0 });

/** `GET /v1/tagging/status`. */
export const TaggingStatus = Type.Object(
  {
    pending: bookmarkCount,
    done: bookmarkCount,
    failed: bookmarkCount,
    /** Whether it made progress in the last few minutes, and there's more to do. */
    running: Type.Boolean(),
    lastRunAt: Type.Optional(DateTime),
  },
  { additionalProperties: false },
);
export type TaggingStatus = Static<typeof TaggingStatus>;
