import { ErrorEnvelope } from '@fav/shared';
import { Value } from 'typebox/value';
import { ApiError } from './api-error.ts';

/** A connection that broke silently would otherwise hold up everything that waits for it. */
const REQUEST_TIMEOUT_MS = 30_000;

type QueryValue = string | number | boolean | undefined;

export interface ApiFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Sent as JSON. */
  body?: unknown;
  /** `undefined` values are left out; a list repeats its key (`tag=a&tag=b`). */
  query?: Record<string, QueryValue | string[]>;
  signal?: AbortSignal | undefined;
}

/**
 * Calls the API and returns the parsed body, typed by the caller with the
 * shared schema's type (`undefined` for a 204). Any failure throws `ApiError`.
 */
export async function apiFetch<ResponseBody = undefined>(
  apiPath: string,
  { method = 'GET', body, query, signal }: ApiFetchOptions = {},
): Promise<ResponseBody> {
  const requestInit: RequestInit = { method, credentials: 'same-origin', signal: withTimeout(signal) };

  if (body !== undefined) {
    requestInit.headers = { 'content-type': 'application/json' };
    requestInit.body = JSON.stringify(body);
  }

  let response: Response;

  try {
    response = await fetch(apiPath + toQueryString(query), requestInit);
  } catch (networkError) {
    // TanStack Query cancels requests on purpose; that's not a failure to report.
    if (signal?.aborted) {
      throw networkError;
    }

    throw serverUnreachable();
  }

  if (!response.ok) {
    throw await toApiError(response);
  }

  if (response.status === 204) {
    return undefined as ResponseBody;
  }

  try {
    return (await response.json()) as ResponseBody;
  } catch (parseError) {
    if (signal?.aborted) {
      throw parseError;
    }

    if (parseError instanceof DOMException && parseError.name === 'TimeoutError') {
      throw serverUnreachable();
    }

    throw unexpectedAnswer(response);
  }
}

function withTimeout(signal: AbortSignal | undefined): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function serverUnreachable(): ApiError {
  return new ApiError({
    code: 'UNAVAILABLE',
    status: 0,
    message: 'Can’t reach the server. Check your connection and try again.',
  });
}

function toQueryString(query: ApiFetchOptions['query'] = {}): string {
  const searchParams = new URLSearchParams();

  for (const [paramName, paramValue] of Object.entries(query)) {
    if (paramValue === undefined) {
      continue;
    }

    for (const singleValue of Array.isArray(paramValue) ? paramValue : [paramValue]) {
      searchParams.append(paramName, String(singleValue));
    }
  }

  return searchParams.size > 0 ? `?${searchParams.toString()}` : '';
}

async function toApiError(response: Response): Promise<ApiError> {
  const responseBody: unknown = await response.json().catch(() => null);

  if (Value.Check(ErrorEnvelope, responseBody)) {
    return new ApiError({ ...responseBody.error, status: response.status });
  }

  return unexpectedAnswer(response);
}

/** Not from the API itself: a proxy's HTML error page, for example. */
function unexpectedAnswer(response: Response): ApiError {
  return new ApiError({
    code: 'INTERNAL',
    status: response.status,
    message: `The server sent an answer the app can’t read (${response.status}).`,
    requestId: response.headers.get('x-request-id') ?? undefined,
  });
}
