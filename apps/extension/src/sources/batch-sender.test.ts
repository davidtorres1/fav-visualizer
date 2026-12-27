import type { XPost, XSyncBatch } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test, vi } from 'vitest';
import { installFakeChrome } from '../../test/fake-chrome/index.ts';
import { API_ORIGIN, errorResponse, mswServer } from '../../test/msw.ts';
import '../../test/idle-worker.ts';
import { storedPairing } from '../storage/pairing.ts';
import { createBatchQueue } from './batch-queue.ts';
import { sendWaitingBatches } from './batch-sender.ts';
import { readUploadedPostIds } from './x/uploaded-posts.ts';

beforeEach(async () => {
  installFakeChrome();

  vi.spyOn(console, 'warn').mockReturnValue(undefined);

  await storedPairing.set({ status: 'paired', deviceId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc', token: 'secret' });
});

const makePost = (postId: string): XPost => ({
  postId,
  url: `https://x.com/ada/status/${postId}`,
  authorHandle: 'ada',
  authorName: 'Ada',
  text: `Post ${postId}`,
  postedAt: '2026-01-01T10:00:00.000Z',
  links: [],
  media: [],
});

const runId = '0190b6c4-7e3a-7c1d-8f2e-123456789abd';

const makeBatch = (batchNumber: number, isLast = false) => ({
  batchNumber,
  sourceBatch: {
    kind: 'x' as const,
    runId,
    account: { id: '12', handle: 'me' },
    items: [makePost(String(batchNumber))],
    final: isLast,
    reachedEnd: isLast,
  },
});

/** Collects what arrives, except for what `refuseWith` answers. */
function mockSourcesApi(refuseWith: (sourceBatch: XSyncBatch) => Response | undefined = () => undefined) {
  const arrivedBatches: XSyncBatch[] = [];

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/sources/sync`, async ({ request }) => {
      const sourceBatch = (await request.json()) as XSyncBatch;

      const refusal = refuseWith(sourceBatch);

      if (refusal) {
        return refusal;
      }

      arrivedBatches.push(sourceBatch);

      return HttpResponse.json({ created: 1, updated: 0, removed: 0 });
    }),
  );

  return arrivedBatches;
}

const listSent = (arrivedBatches: XSyncBatch[]) =>
  arrivedBatches.map(({ items, reachedEnd }) => [items[0]!.postId, reachedEnd]);

test('sends a run in order, and remembers which posts the server has', async () => {
  const arrivedBatches = mockSourcesApi();

  const batchQueue = createBatchQueue();

  await batchQueue.append([makeBatch(1), makeBatch(2), makeBatch(3, true)]);

  await sendWaitingBatches(batchQueue);

  expect(listSent(arrivedBatches)).toEqual([['1', false], ['2', false], ['3', true]]);
  expect(await batchQueue.readOldest(10)).toEqual([]);
  expect(await readUploadedPostIds('12')).toEqual(new Set(['1', '2', '3']));
  expect(await readUploadedPostIds('13')).toEqual(new Set());
});

test('keeps what a server that is down did not get, and finishes the run later', async () => {
  let isDown = true;

  const arrivedBatches = mockSourcesApi(({ items }) =>
    isDown && items[0]!.postId === '2' ? errorResponse('UNAVAILABLE') : undefined,
  );

  const batchQueue = createBatchQueue();

  await batchQueue.append([makeBatch(1), makeBatch(2), makeBatch(3, true)]);

  await expect(sendWaitingBatches(batchQueue)).rejects.toThrow();

  expect(await batchQueue.readOldest(10)).toHaveLength(2);
  expect(await readUploadedPostIds('12')).toEqual(new Set(['1']));

  isDown = false;

  // By a new worker.
  await sendWaitingBatches(createBatchQueue());

  expect(listSent(arrivedBatches)).toEqual([['1', false], ['2', false], ['3', true]]);
});

test('a run with a refused part no longer counts as whole', async () => {
  const arrivedBatches = mockSourcesApi(({ items }) =>
    items[0]!.postId === '2' ? errorResponse('VALIDATION_FAILED') : undefined,
  );

  const batchQueue = createBatchQueue();

  await batchQueue.append([makeBatch(1), makeBatch(2), makeBatch(3, true)]);

  await sendWaitingBatches(batchQueue);

  expect(listSent(arrivedBatches)).toEqual([['1', false], ['3', false]]);
  expect(await readUploadedPostIds('12')).toEqual(new Set(['1', '3']));
});

test('neither does one that lost a part, such as to a new version of the extension', async () => {
  const arrivedBatches = mockSourcesApi();

  const batchQueue = createBatchQueue();

  await batchQueue.append([makeBatch(2), makeBatch(3, true)]);

  await sendWaitingBatches(batchQueue);

  expect(listSent(arrivedBatches)).toEqual([['2', false], ['3', false]]);
});
