import { Type, type Static } from 'typebox';
import { DateTime } from '../common.ts';

/*
 * One value over these limits gets its whole batch refused, so the extension
 * cuts longer texts and lists, and leaves out links that are too long.
 */

export const MAX_POST_TEXT = 25_000;

export const MAX_POST_LINKS = 20;

export const MAX_POST_MEDIA = 10;

/** X's ids are numbers too large for JavaScript. */
export const XId = Type.String({ pattern: '^[0-9]{1,20}$' });
export type XId = Static<typeof XId>;

/** Without the `@`. */
export const XHandle = Type.String({ pattern: '^[A-Za-z0-9_]{1,50}$' });
export type XHandle = Static<typeof XHandle>;

/** These are shown as links, so nothing but web addresses. */
export const WebUrl = Type.String({ format: 'uri', maxLength: 4096, pattern: '^https?://' });
export type WebUrl = Static<typeof WebUrl>;

export const XMedia = Type.Object({ type: Type.Enum(['photo', 'video', 'gif']), url: WebUrl });
export type XMedia = Static<typeof XMedia>;

/** What a placement keeps of a post, apart from its id and address. */
export const xPostFields = {
  authorHandle: XHandle,
  authorName: Type.String({ maxLength: 200 }),
  text: Type.String({ maxLength: MAX_POST_TEXT }),
  postedAt: DateTime,
  /** Those in the text, expanded. */
  links: Type.Array(WebUrl, { maxItems: MAX_POST_LINKS }),
  media: Type.Array(XMedia, { maxItems: MAX_POST_MEDIA }),
};

/** A bookmarked post, as the extension reads it. */
export const XPost = Type.Object(
  {
    postId: XId,
    url: Type.String({ maxLength: 200, pattern: '^https://x\\.com/[A-Za-z0-9_]+/status/[0-9]+$' }),
    ...xPostFields,
  },
  { additionalProperties: false },
);
export type XPost = Static<typeof XPost>;
