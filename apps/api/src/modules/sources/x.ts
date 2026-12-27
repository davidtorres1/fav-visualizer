import { xPostFields } from '@fav/shared';
import { Type } from 'typebox';
import type { SourceDefinition } from './source-definition.ts';

/** What `normalizeUrl` makes of every URL of a post. */
const POST_KEY_PREFIX = 'x.com/i/status/';

/** The posts someone bookmarked on X, read by the extension (TD §3.2). The app never changes anything there. */
export const xSource: SourceDefinition<'x'> = {
  kind: 'x',
  writes: { create: false, remove: false, updateTitle: false },
  metadata: Type.Object(xPostFields, { additionalProperties: false }),
  ownsUrl: (normalizedKey) => normalizedKey.startsWith(POST_KEY_PREFIX),
  // Without a login, X shows no post.
  linkCheck: false,
};
