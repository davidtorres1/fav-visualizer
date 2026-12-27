import { testSchemaCases } from '../../../test/schema-cases.ts';
import { Source } from '../api/sources.ts';
import { SourceSyncBatch, SourceSyncResponse } from './sync.ts';
import { XPost } from './x.ts';

const exampleId = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const minimalPost = {
  postId: '20',
  url: 'https://x.com/jack/status/20',
  authorHandle: 'jack',
  authorName: 'jack',
  text: 'just setting up my twttr',
  postedAt: '2006-03-21T20:50:14.000Z',
  links: [],
  media: [],
};

const link = 'https://example.com/a';

const photo = { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' };

const fullBatch = {
  kind: 'x',
  runId: exampleId,
  account: { id: '12', handle: 'jack' },
  items: [minimalPost],
  final: true,
  reachedEnd: false,
};

const xSource = { id: exampleId, kind: 'x', name: 'X (@jack)', accountHandle: 'jack', placements: 3 };

testSchemaCases([
  {
    name: 'XPost',
    schema: XPost,
    valid: [
      minimalPost,
      {
        ...minimalPost,
        text: 'a'.repeat(25_000),
        links: Array.from({ length: 20 }, () => link),
        media: [photo, { ...photo, type: 'video' }, { ...photo, type: 'gif' }],
      },
    ],
    invalid: {
      'a text of 25,001 characters': { ...minimalPost, text: 'a'.repeat(25_001) },
      'an id as a number': { ...minimalPost, postId: 20 },
      'the url of another site': { ...minimalPost, url: 'https://example.com/jack/status/20' },
      'a handle with its @': { ...minimalPost, authorHandle: '@jack' },
      'a link that runs code': { ...minimalPost, links: ['javascript:alert(1)'] },
      '21 links': { ...minimalPost, links: Array.from({ length: 21 }, () => link) },
      '11 media': { ...minimalPost, media: Array.from({ length: 11 }, () => photo) },
      'an unknown type of media': { ...minimalPost, media: [{ ...photo, type: 'poll' }] },
    },
  },
  {
    name: 'SourceSyncBatch',
    schema: SourceSyncBatch,
    valid: [fullBatch, { ...fullBatch, items: [] }, { ...fullBatch, items: Array.from({ length: 200 }, () => minimalPost) }],
    invalid: {
      '201 posts': { ...fullBatch, items: Array.from({ length: 201 }, () => minimalPost) },
      'a browser': { ...fullBatch, kind: 'browser' },
      'no account': { ...fullBatch, account: undefined },
      'an invalid post': { ...fullBatch, items: [{ ...minimalPost, text: undefined }] },
    },
  },
  {
    name: 'SourceSyncResponse',
    schema: SourceSyncResponse,
    valid: [{ created: 1, updated: 0, removed: 3 }],
    invalid: { 'a missing count': { created: 1, updated: 0 } },
  },
  {
    name: 'Source',
    schema: Source,
    valid: [
      { id: exampleId, kind: 'browser', name: 'Work Chrome', deviceId: exampleId, placements: 0 },
      { ...xSource, lastSyncedAt: '2026-12-26T10:00:00Z', lastFullSyncAt: '2026-12-26T10:00:00Z' },
    ],
    invalid: {
      'an unknown kind': { ...xSource, kind: 'rss' },
      'the id of the account': { ...xSource, accountId: '12' },
    },
  },
]);
