import type { ErrorCode } from '@fav/shared';
import { http } from 'msw';
import { describe, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../test/msw.ts';
import { apiFetch } from './client.ts';
import { createQueryClient } from './query-client.ts';

/** Runs a query that always fails with `errorCode`, and counts the requests it made. */
async function runFailingQuery(errorCode: ErrorCode) {
  let requestCount = 0;

  mswServer.use(
    http.get('/v1/things', () => {
      requestCount++;

      return errorResponse(errorCode);
    }),
  );

  const onUnauthenticated = vi.fn();

  const queryClient = createQueryClient({ onUnauthenticated, retryDelay: () => 0 });

  await expect(
    queryClient.fetchQuery({
      queryKey: ['things'],
      queryFn: () => apiFetch('/v1/things'),
      // fetchQuery turns retries off by default; pages use useQuery, which doesn't.
      retry: queryClient.getDefaultOptions().queries!.retry!,
    }),
  ).rejects.toMatchObject({ code: errorCode });

  return { requestCount, onUnauthenticated };
}

describe('createQueryClient', () => {
  test('does not retry a 400', async () => {
    const { requestCount, onUnauthenticated } = await runFailingQuery('VALIDATION_FAILED');

    expect(requestCount).toBe(1);
    expect(onUnauthenticated).not.toHaveBeenCalled();
  });

  test('retries a 503', async () => {
    expect((await runFailingQuery('UNAVAILABLE')).requestCount).toBe(4);
  });

  test('a 401 on a query calls the hook, without retrying', async () => {
    const { requestCount, onUnauthenticated } = await runFailingQuery('UNAUTHENTICATED');

    expect(requestCount).toBe(1);
    expect(onUnauthenticated).toHaveBeenCalledOnce();
  });

  test('a wrong password is not an expired session', async () => {
    expect((await runFailingQuery('INVALID_CREDENTIALS')).onUnauthenticated).not.toHaveBeenCalled();
  });

  test('a 401 on a mutation calls the hook too', async () => {
    mswServer.use(http.post('/v1/things', () => errorResponse('UNAUTHENTICATED')));

    const onUnauthenticated = vi.fn();

    const queryClient = createQueryClient({ onUnauthenticated });

    const failingMutation = queryClient.getMutationCache().build(queryClient, {
      mutationFn: () => apiFetch('/v1/things', { method: 'POST' }),
    });

    await expect(failingMutation.execute(undefined)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    expect(onUnauthenticated).toHaveBeenCalledOnce();
  });
});
