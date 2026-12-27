import { MAX_POST_LINKS, MAX_POST_MEDIA, MAX_POST_TEXT, WebUrl, XMedia, XPost } from '@fav/shared';
import { Value } from 'typebox/value';

export interface ParsedTimeline {
  /** False when it doesn't look like a list of bookmarks at all. */
  isRecognized: boolean;
  /** The latest saved first. */
  posts: XPost[];
  /** How many posts are there, but in a format this version can't read. */
  unreadablePosts: number;
  /** X has nothing after this. */
  end: boolean;
  /** What the request for the next part sends. */
  nextCursor: string | null;
}

const MAX_AUTHOR_NAME = 200;

/** X escapes these three in a post's text, and nothing else. */
const ESCAPED_CHARACTERS: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&' };

/**
 * Reads what X's web app gets for its bookmarks page. The only code that knows this
 * format, which X changes whenever it wants (TD §3.2).
 */
export function parseTimeline(timelineJson: unknown): ParsedTimeline {
  const instructions = Object.values(asRecord(readPath(timelineJson, 'data')))
    .map((timelineHolder) => readPath(timelineHolder, 'timeline', 'instructions'))
    .find(Array.isArray) as unknown[] | undefined;

  const entries = (instructions ?? []).flatMap((instruction) => [
    ...asList(readPath(instruction, 'entries')),
    ...asList(readPath(instruction, 'entry')),
  ]);

  const cursorEntries = entries.filter((entry) => typeof readPath(entry, 'content', 'cursorType') === 'string');

  const postResults = entries.flatMap((entry) => {
    const itemContent = readPath(entry, 'content', 'itemContent');

    return readPath(itemContent, 'tweet_results') === undefined ? [] : [readPath(itemContent, 'tweet_results', 'result')];
  });

  // The author deleted it, or no longer shows it. X still lists it, without its text.
  const shownResults = postResults.filter(
    (postResult) => postResult !== undefined && !/Tombstone|Unavailable/.test(String(readPath(postResult, '__typename'))),
  );

  const posts = shownResults.map(toPost).filter((post) => post !== null);

  const nextCursor = readPath(
    cursorEntries.find((entry) => readPath(entry, 'content', 'cursorType') === 'Bottom'),
    'content',
    'value',
  );

  const hasOnlyCursors = cursorEntries.length === entries.length;

  return {
    // Something other than posts alone may be posts in a new format.
    isRecognized: instructions !== undefined && (hasOnlyCursors || postResults.length > 0),
    posts,
    unreadablePosts: shownResults.length - posts.length,
    end: hasOnlyCursors && typeof nextCursor === 'string',
    nextCursor: typeof nextCursor === 'string' ? nextCursor : null,
  };
}

function toPost(postResult: unknown): XPost | null {
  // Around posts with limits on who may answer, for example.
  const tweet = readPath(postResult, 'tweet') ?? postResult;

  const legacy = readPath(tweet, 'legacy');

  const author = readPath(tweet, 'core', 'user_results', 'result');

  const authorHandle = readPath(author, 'core', 'screen_name') ?? readPath(author, 'legacy', 'screen_name');

  const authorName = readPath(author, 'core', 'name') ?? readPath(author, 'legacy', 'name');

  // Only long posts have one. The other text is cut then.
  const longText = readPath(tweet, 'note_tweet', 'note_tweet_results', 'result');

  const rawText = readPath(longText, 'text') ?? readPath(legacy, 'full_text');

  const urlEntities = asList(readPath(longText, 'entity_set', 'urls') ?? readPath(legacy, 'entities', 'urls'));

  const mediaEntities = asList(readPath(legacy, 'extended_entities', 'media') ?? readPath(legacy, 'entities', 'media'));

  const postId = readPath(tweet, 'rest_id');

  const postedAt = new Date(String(readPath(legacy, 'created_at')));

  if (typeof rawText !== 'string' || typeof authorName !== 'string' || Number.isNaN(postedAt.getTime())) {
    return null;
  }

  const post = {
    postId,
    url: `https://x.com/${String(authorHandle)}/status/${String(postId)}`,
    authorHandle,
    authorName: cutText(authorName, MAX_AUTHOR_NAME),
    text: cutText(readableText(rawText, urlEntities, mediaEntities), MAX_POST_TEXT),
    postedAt: postedAt.toISOString(),
    links: [...new Set(urlEntities.map((urlEntity) => readPath(urlEntity, 'expanded_url')))]
      .filter((expandedUrl) => Value.Check(WebUrl, expandedUrl))
      .slice(0, MAX_POST_LINKS),
    media: mediaEntities
      .map(toMedia)
      .filter((media) => Value.Check(XMedia, media))
      .slice(0, MAX_POST_MEDIA),
  };

  return Value.Check(XPost, post) ? post : null;
}

/** With whole addresses instead of X's short ones, and without those of the media, which are shown apart. */
function readableText(rawText: string, urlEntities: unknown[], mediaEntities: unknown[]): string {
  const replacements = [
    ...urlEntities.map((urlEntity) => [readPath(urlEntity, 'url'), readPath(urlEntity, 'expanded_url')]),
    ...mediaEntities.map((mediaEntity) => [readPath(mediaEntity, 'url'), '']),
  ];

  // First, because what replaces them isn't escaped.
  let text = unescapeText(rawText);

  for (const [shortUrl, wholeUrl] of replacements) {
    if (typeof shortUrl === 'string' && shortUrl !== '' && typeof wholeUrl === 'string') {
      text = text.replaceAll(shortUrl, () => wholeUrl);
    }
  }

  return text.trim();
}

function unescapeText(escapedText: string): string {
  return escapedText.replace(/&(?:lt|gt|amp);/g, (escapedCharacter) => ESCAPED_CHARACTERS[escapedCharacter]!);
}

function toMedia(mediaEntity: unknown): unknown {
  const mediaType = readPath(mediaEntity, 'type');

  const pictureUrl = readPath(mediaEntity, 'media_url_https');

  if (mediaType === 'photo') {
    return { type: 'photo', url: pictureUrl };
  }

  // The best one that plays without X's own player.
  const [bestVariant] = asList(readPath(mediaEntity, 'video_info', 'variants'))
    .filter((variant) => readPath(variant, 'content_type') === 'video/mp4')
    .sort((leftVariant, rightVariant) => bitrateOf(rightVariant) - bitrateOf(leftVariant));

  return {
    type: mediaType === 'animated_gif' ? 'gif' : mediaType,
    url: readPath(bestVariant, 'url') ?? pictureUrl,
  };
}

const bitrateOf = (variant: unknown) => Number(readPath(variant, 'bitrate') ?? 0);

/** toWellFormed: cutting may leave half an emoji. */
const cutText = (text: string, maxLength: number) =>
  text.length > maxLength ? text.slice(0, maxLength).toWellFormed() : text;

/** Undefined when any step isn't there. */
function readPath(node: unknown, ...fieldNames: string[]): unknown {
  return fieldNames.reduce((currentNode, fieldName) => asRecord(currentNode)[fieldName], node);
}

function asRecord(node: unknown): Record<string, unknown> {
  return typeof node === 'object' && node !== null ? (node as Record<string, unknown>) : {};
}

/** A single thing counts as a list of one. */
function asList(node: unknown): unknown[] {
  return node === undefined || node === null ? [] : Array.isArray(node) ? (node as unknown[]) : [node];
}
