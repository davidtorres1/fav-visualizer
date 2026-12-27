import { Type, type Static } from 'typebox';
import { Uuid } from '../common.ts';

/** `POST /v1/bookmarks/check`: check these links now, instead of when it's their turn. */
export const CheckLinksRequest = Type.Object(
  { ids: Type.Array(Uuid, { minItems: 1, maxItems: 500 }) },
  { additionalProperties: false },
);
export type CheckLinksRequest = Static<typeof CheckLinksRequest>;

/** Bookmarks in the trash, and those of sources that can't be checked, don't count. */
export const CheckLinksResponse = Type.Object(
  { queued: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);
export type CheckLinksResponse = Static<typeof CheckLinksResponse>;
