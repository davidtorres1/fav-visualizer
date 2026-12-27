import { Type, type Static } from 'typebox';

/** Marks what the capture script posts to the relay, among the page's own messages. */
export const CAPTURE_CHANNEL = 'fav-visualizer:x-capture';

/** An answer to the page's own request for bookmarks. From a web page, so nothing in it is trusted. */
export const CapturedResponse = Type.Object({
  type: Type.Literal('x-response'),
  /** With the cursor it asked for. */
  requestUrl: Type.String(),
  status: Type.Integer(),
  body: Type.String(),
  /** Who is signed in, if the page says so: checked by the reader. */
  account: Type.Unknown(),
});
export type CapturedResponse = Static<typeof CapturedResponse>;

/** Asks the relay to scroll, so that the page loads more. */
export const SCROLL_MESSAGE = { type: 'x-scroll' } as const;
