import { http, HttpResponse } from 'msw';
import { describe, expect, test, vi } from 'vitest';
import { errorResponse, mswServer } from '../../test/msw.ts';
import { ApiError } from './api-error.ts';
import { apiFetch } from './client.ts';

async function catchApiError(pendingCall: Promise<unknown>): Promise<ApiError> {
  const caughtError: unknown = await pendingCall.then(
    () => null,
    (callError: unknown) => callError,
  );

  if (!(caughtError instanceof ApiError)) {
    throw new Error('Expected an ApiError');
  }

  return caughtError;
}

describe('apiFetch', () => {
  test('sends JSON and query params, and returns the parsed body', async () => {
    let receivedRequest: { url: string; body: unknown } | undefined;

    mswServer.use(
      http.post('/v1/things', async ({ request }) => {
        receivedRequest = { url: request.url, body: await request.json() };

        return HttpResponse.json({ id: 't1' }, { status: 201 });
      }),
    );

    const createdThing = await apiFetch<{ id: string }>('/v1/things', {
      method: 'POST',
      body: { name: 'a' },
      query: { tag: ['css', 'a&b'], limit: 5, cursor: undefined },
    });

    expect(createdThing).toEqual({ id: 't1' });
    expect(receivedRequest?.body).toEqual({ name: 'a' });
    expect(new URL(receivedRequest!.url).search).toBe('?tag=css&tag=a%26b&limit=5');
  });

  test('returns undefined for a 204', async () => {
    mswServer.use(http.post('/v1/auth/logout', () => new HttpResponse(null, { status: 204 })));

    expect(await apiFetch('/v1/auth/logout', { method: 'POST' })).toBeUndefined();
  });

  test('turns an error envelope into an ApiError', async () => {
    mswServer.use(
      http.post('/v1/bookmarks', () =>
        errorResponse('BOOKMARK_EXISTS', { message: 'Already there.', details: { existingId: 'b1' } }),
      ),
    );

    const apiError = await catchApiError(apiFetch('/v1/bookmarks', { method: 'POST', body: {} }));

    expect(apiError).toMatchObject({
      code: 'BOOKMARK_EXISTS',
      status: 409,
      message: 'Already there.',
      details: { existingId: 'b1' },
      requestId: 'req-test',
    });
  });

  test('turns a non-JSON 502 into an INTERNAL ApiError', async () => {
    mswServer.use(http.get('/v1/things', () => HttpResponse.html('<h1>Bad gateway</h1>', { status: 502 })));

    expect(await catchApiError(apiFetch('/v1/things'))).toMatchObject({ code: 'INTERNAL', status: 502 });
  });

  test('turns a 200 that is not JSON into an INTERNAL ApiError', async () => {
    mswServer.use(http.get('/v1/things', () => HttpResponse.html('<h1>index.html</h1>')));

    expect(await catchApiError(apiFetch('/v1/things'))).toMatchObject({ code: 'INTERNAL', status: 200 });
  });

  test('turns a lost connection into an UNAVAILABLE ApiError', async () => {
    mswServer.use(http.get('/v1/things', () => HttpResponse.error()));

    expect(await catchApiError(apiFetch('/v1/things'))).toMatchObject({ code: 'UNAVAILABLE', status: 0 });
  });

  test('gives up on a request that hangs', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((delayMs) => {
      expect(delayMs).toBe(30_000);

      return AbortSignal.abort(new DOMException('Too long', 'TimeoutError'));
    });

    try {
      mswServer.use(http.get('/v1/devices', () => new Promise<never>(() => undefined)));

      expect(await catchApiError(apiFetch('/v1/devices', { signal: new AbortController().signal }))).toMatchObject({
        code: 'UNAVAILABLE',
        status: 0,
      });
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  test('passes a cancelled request through as an abort', async () => {
    mswServer.use(http.get('/v1/things', () => HttpResponse.json({})));

    const abortController = new AbortController();

    abortController.abort();

    await expect(apiFetch('/v1/things', { signal: abortController.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
