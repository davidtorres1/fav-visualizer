import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from './api-error.ts';

const MAX_RETRIES = 3;

export interface QueryClientOptions {
  /** Called when any query or mutation finds the session gone. */
  onUnauthenticated: () => void;
  /** Pause before each retry. Exponential from 1 s by default; tests shorten it. */
  retryDelay?: (failedAttempts: number) => number;
}

export function createQueryClient({
  onUnauthenticated,
  retryDelay = (failedAttempts) => Math.min(1_000 * 2 ** failedAttempts, 30_000),
}: QueryClientOptions): QueryClient {
  // By code, not by status: a wrong password on the login form is a 401 too.
  const watchForExpiredSession = (requestError: unknown) => {
    if (requestError instanceof ApiError && requestError.code === 'UNAUTHENTICATED') {
      onUnauthenticated();
    }
  };

  return new QueryClient({
    queryCache: new QueryCache({ onError: watchForExpiredSession }),
    mutationCache: new MutationCache({ onError: watchForExpiredSession }),
    defaultOptions: {
      // 'always': when offline, fail with a message instead of waiting silently.
      queries: { retry: shouldRetry, retryDelay, networkMode: 'always' },
      // Mutations aren't retried: the user sees the error and decides.
      mutations: { retry: false, networkMode: 'always' },
    },
  });
}

/** The same request would fail the same way on a 4xx; a 5xx or a lost connection may pass. */
function shouldRetry(failedAttempts: number, requestError: unknown): boolean {
  const isClientError =
    requestError instanceof ApiError && requestError.status >= 400 && requestError.status < 500;

  return !isClientError && failedAttempts < MAX_RETRIES;
}
