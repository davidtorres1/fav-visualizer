import type { ErrorCode, ErrorEnvelope } from '@fav/shared';
import { ERROR_STATUS } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

/**
 * The fake API. Each test adds the handlers it needs with `mswServer.use()`. Always
 * there is only what many pages ask for: a ticket for the WebSocket, the tags,
 * how far the tagging is, and the sources.
 */
export const mswServer = setupServer(
  http.post('/v1/ws-ticket', () =>
    HttpResponse.json({ ticket: 'test-ticket', expiresAt: '2030-01-01T00:00:00.000Z' }),
  ),
  http.get('/v1/tags', () => HttpResponse.json({ items: [] })),
  http.get('/v1/sources', () => HttpResponse.json({ items: [] })),
  http.get('/v1/tagging/status', () => HttpResponse.json({ pending: 0, done: 0, failed: 0, running: false })),
);

/** An error response shaped like the real API's. */
export function errorResponse(
  errorCode: ErrorCode,
  { message = 'Error message.', details }: { message?: string; details?: unknown } = {},
) {
  const errorEnvelope: ErrorEnvelope = {
    error: { code: errorCode, message, requestId: 'req-test', ...(details === undefined ? {} : { details }) },
  };

  return HttpResponse.json(errorEnvelope, { status: ERROR_STATUS[errorCode] });
}
