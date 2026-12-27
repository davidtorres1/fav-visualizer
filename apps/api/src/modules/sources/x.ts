import { xPostFields, type Placement, type XPost } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { cleanText } from '../../lib/clean-text.ts';
import type { SourceDefinition } from './source-definition.ts';

/** What `normalizeUrl` makes of every URL of a post. */
const POST_KEY_PREFIX = 'x.com/i/status/';

/** How much of a post's text its title shows. */
const TITLE_TEXT_LENGTH = 100;

const XMetadata = Type.Object(xPostFields, { additionalProperties: false });
type XMetadata = Static<typeof XMetadata>;

/** The posts someone bookmarked on X, read by the extension (TD §3.2). The app never changes anything there. */
export const xSource: SourceDefinition<'x'> = {
  kind: 'x',
  writes: { create: false, remove: false, updateTitle: false },
  metadata: XMetadata,
  ownsUrl: (normalizedKey) => normalizedKey.startsWith(POST_KEY_PREFIX),
  // Without a login, X shows no post.
  linkCheck: false,
  nameSource: (accountHandle) => `X (@${accountHandle})`,

  toPlacement: ({ postId, url, ...postFields }) => {
    const metadata: XMetadata = {
      ...postFields,
      authorName: cleanText(postFields.authorName),
      text: cleanText(postFields.text),
    };

    return {
      externalId: postId,
      url,
      title: titleOf(metadata),
      metadata,
      content: {
        text: metadata.text,
        imageUrl: metadata.media.find(({ type }) => type === 'photo')?.url ?? null,
        siteName: 'X',
      },
    };
  },

  showPlacement: ({ sourceId, sourceName, externalId, url, metadata }): Extract<Placement, { kind: 'x' }> => ({
    // Only `toPlacement` writes it.
    ...(metadata as XMetadata),
    kind: 'x',
    sourceId,
    sourceName,
    postId: externalId,
    url,
  }),
};

function titleOf({ authorHandle, text }: Pick<XPost, 'authorHandle' | 'text'>): string {
  const textInOneLine = text.replace(/\s+/g, ' ').trim();

  // Only a photo, for example.
  if (textInOneLine === '') {
    return `Post by @${authorHandle}`;
  }

  // By character, so that no emoji is cut in half.
  const textCharacters = [...textInOneLine];

  const shownText =
    textCharacters.length > TITLE_TEXT_LENGTH
      ? `${textCharacters.slice(0, TITLE_TEXT_LENGTH).join('').trimEnd()}…`
      : textInOneLine;

  return `@${authorHandle}: ${shownText}`;
}
