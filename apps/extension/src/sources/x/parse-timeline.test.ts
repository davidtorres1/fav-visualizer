import { readFileSync } from 'node:fs';
import { XPost } from '@fav/shared';
import { Value } from 'typebox/value';
import { expect, test } from 'vitest';
import { parseTimeline } from './parse-timeline.ts';

const readFixture = (fixtureName: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../test/fixtures/x/${fixtureName}.json`, import.meta.url), 'utf8'));

const firstPage = parseTimeline(readFixture('first-page'));

const postById = (postId: string) => firstPage.posts.find((post) => post.postId === postId)!;

test('reads every bookmarked post, in the order of the list', () => {
  expect(firstPage.isRecognized).toBe(true);
  expect(firstPage.posts.map(({ postId }) => postId)).toEqual(['1005', '1004', '1003', '1002', '1001']);
  expect(firstPage.posts.every((post) => Value.Check(XPost, post))).toBe(true);
  expect(firstPage).toMatchObject({ end: false, nextCursor: 'bottom-1', unreadablePosts: 0 });
});

test('shows whole links and plain characters in the text', () => {
  expect(postById('1005')).toEqual({
    postId: '1005',
    url: 'https://x.com/ada/status/1005',
    authorHandle: 'ada',
    authorName: 'Ada Lovelace',
    text: 'Two links: https://example.com/a?x=1&y=2 and https://example.org/b where 1 < 2',
    postedAt: '2026-01-01T10:00:00.000Z',
    links: ['https://example.com/a?x=1&y=2', 'https://example.org/b'],
    media: [],
  });
});

test('has all of a long post, also from an author in the older format', () => {
  const longPost = postById('1004');

  expect(longPost.text).toMatch(/^A long story & its end\. .*Read more: https:\/\/example\.com\/long$/);
  expect(longPost.text.length).toBeGreaterThan(500);
  expect(longPost.links).toEqual(['https://example.com/long']);
  expect(longPost.authorHandle).toBe('grace_h');
});

test('has photos, and the best file of videos and GIFs, whose address leaves the text', () => {
  const { text, media } = postById('1003');

  expect(text).toBe('Look at this');
  expect(media).toEqual([
    { type: 'photo', url: 'https://pbs.twimg.com/media/p1.jpg' },
    { type: 'video', url: 'https://video.twimg.com/v1-large.mp4' },
    { type: 'gif', url: 'https://video.twimg.com/g1.mp4' },
  ]);
});

test('a quoted post is no bookmark', () => {
  expect(postById('1002').text).toBe('I agree with this');
  expect(postById('9001')).toBeUndefined();
});

test('nothing but cursors is the end', () => {
  expect(parseTimeline(readFixture('last-page'))).toEqual({
    isRecognized: true,
    posts: [],
    unreadablePosts: 0,
    end: true,
    nextCursor: 'bottom-2',
  });
});

test('an unknown shape gives nothing, and never the end', () => {
  const unknownShapes = [
    readFixture('unknown-shape'),
    undefined,
    null,
    'text',
    [],
    { errors: [{ message: 'Over capacity' }], data: {} },
    // Posts under another name would otherwise look like an empty list.
    {
      data: {
        bookmark_timeline_v2: {
          timeline: { instructions: [{ entries: [{ entryId: 'post-1', content: { post: {} } }] }] },
        },
      },
    },
  ];

  for (const unknownShape of unknownShapes) {
    expect(parseTimeline(unknownShape)).toMatchObject({ isRecognized: false, posts: [], end: false });
  }
});

test('counts posts it cannot read', () => {
  const changedPage = JSON.parse(JSON.stringify(readFixture('first-page')).replaceAll('"full_text"', '"body"')) as unknown;

  const { posts, unreadablePosts } = parseTimeline(changedPage);

  // The long one has its text elsewhere.
  expect(posts.map(({ postId }) => postId)).toEqual(['1004']);
  expect(unreadablePosts).toBe(4);
});
