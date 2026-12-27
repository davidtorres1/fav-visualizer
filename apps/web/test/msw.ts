import type { ErrorCode, ErrorEnvelope } from '@fav/shared';
import { ERROR_STATUS } from '@fav/shared';
import { HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

/** The fake API. Each test adds the handlers it needs with `mswServer.use()`. */
export const mswServer = setupServer();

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
