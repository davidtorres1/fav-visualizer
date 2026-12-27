import { testSchemaCases } from '../../../test/schema-cases.ts';
import { BookmarkDetail, BookmarkListQuery, BookmarkPage, BookmarkSummary } from './bookmarks.ts';
import { FolderTrees } from './folders.ts';

const exampleId = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const minimalSummary = {
  id: exampleId,
  url: 'https://example.com/a',
  title: 'An article',
  domain: 'example.com',
  tags: [],
  status: 'active',
  lowValue: false,
  sourceIds: [exampleId],
  createdAt: '2026-12-26T10:00:00Z',
};

const fullSummary = {
  ...minimalSummary,
  faviconUrl: 'https://example.com/favicon.ico',
  imageUrl: 'https://example.com/a.png',
  description: 'About things.',
  tags: [{ id: exampleId, name: 'postgres', source: 'llm' }],
  health: { flaggedReason: 'dead', since: '2026-12-26T10:00:00Z' },
};

const browserPlacement = {
  sourceId: exampleId,
  sourceName: 'Work Chrome',
  kind: 'browser',
  nodeId: '42',
  folderPath: ['Bookmarks bar', 'Dev'],
  url: 'https://example.com/a',
  title: 'An article',
};

const xPlacement = {
  sourceId: exampleId,
  sourceName: 'X (@me)',
  kind: 'x',
  postId: '20',
  url: 'https://x.com/jack/status/20',
  authorHandle: 'jack',
  authorName: 'jack',
  text: 'just setting up my twttr',
  postedAt: '2006-03-21T20:50:14.000Z',
  links: ['https://example.com/a'],
  media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }],
};

const minimalDetail = { ...minimalSummary, placements: [browserPlacement], tagging: { status: 'pending' } };

testSchemaCases([
  {
    name: 'BookmarkSummary',
    schema: BookmarkSummary,
    valid: [minimalSummary, fullSummary],
    invalid: {
      'an internal column': { ...minimalSummary, normalizedUrl: 'x' },
      'an unknown status': { ...minimalSummary, status: 'deleted' },
      'an unknown flag reason': { ...fullSummary, health: { flaggedReason: 'slow', since: '2026-12-26T10:00:00Z' } },
      'no tags list': { ...minimalSummary, tags: undefined },
    },
  },
  {
    name: 'BookmarkPage',
    schema: BookmarkPage,
    valid: [
      { items: [], nextCursor: null },
      { items: [minimalSummary], nextCursor: 'abc' },
    ],
    invalid: { 'no nextCursor': { items: [] } },
  },
  {
    name: 'BookmarkDetail',
    schema: BookmarkDetail,
    valid: [
      minimalDetail,
      { ...minimalDetail, placements: [browserPlacement, xPlacement] },
      {
        ...fullSummary,
        placements: [],
        content: { fetchedAt: '2026-12-26T10:00:00Z', excerpt: 'Text', blocked: false },
        linkHealth: {
          lastOutcome: 'ok',
          lastCheckedAt: '2026-12-26T10:00:00Z',
          consecutiveFailures: 0,
          nextCheckAt: '2026-12-27T10:00:00Z',
        },
        tagging: { status: 'failed', error: 'Invalid output' },
      },
    ],
    invalid: {
      'a placement of an unknown kind': { ...minimalDetail, placements: [{ ...browserPlacement, kind: 'rss' }] },
      'an X placement without its post': { ...minimalDetail, placements: [{ ...xPlacement, postId: undefined }] },
      'no tagging': { ...minimalDetail, tagging: undefined },
    },
  },
  {
    name: 'BookmarkListQuery',
    schema: BookmarkListQuery,
    valid: [
      {},
      {
        q: 'kubernetes',
        tag: [exampleId],
        domain: 'example.com',
        sourceId: exampleId,
        folder: ['Bookmarks bar', 'A / B'],
        status: 'trashed',
        flag: 'untagged',
        sort: 'title',
        cursor: 'abc',
        limit: 200,
      },
    ],
    invalid: {
      'sort=foo': { sort: 'foo' },
      'limit=500': { limit: 500 },
      'a tag name': { tag: ['postgres'] },
      'an empty folder path': { folder: [] },
      'an unknown filter': { color: 'red' },
      'a very long q': { q: 'a'.repeat(501) },
    },
  },
  {
    name: 'FolderTrees',
    schema: FolderTrees,
    valid: [
      { sources: [] },
      {
        sources: [
          {
            sourceId: exampleId,
            name: 'Work Chrome',
            tree: [{ name: 'Bookmarks bar', count: 3, children: [{ name: 'Dev', count: 1, children: [] }] }],
          },
        ],
      },
    ],
    invalid: {
      'a nested folder without children': {
        sources: [
          { sourceId: exampleId, name: 'Chrome', tree: [{ name: 'Bar', count: 1, children: [{ name: 'Dev', count: 1 }] }] },
        ],
      },
    },
  },
]);
