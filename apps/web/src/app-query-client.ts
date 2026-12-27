import type { QueryClient } from '@tanstack/react-query';
import { createQueryClient, type QueryClientOptions } from './api/query-client.ts';
import { markLoggedOut } from './features/auth/useMe.ts';

/** The app's query client: any 401 logs the app out, which leads to `/login`. */
export function createAppQueryClient(clientOptions: Pick<QueryClientOptions, 'retryDelay'> = {}): QueryClient {
  const queryClient = createQueryClient({
    ...clientOptions,
    onUnauthenticated: () => {
      markLoggedOut(queryClient);
    },
  });

  return queryClient;
}
