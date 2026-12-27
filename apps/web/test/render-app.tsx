import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { createAppQueryClient } from '../src/app-query-client.ts';
import { createAppRoutes } from '../src/router.tsx';

/** The whole app at `startPath`, as in main.tsx but with a memory router and no retry pauses. */
export function renderApp(startPath = '/', { extraRoutes = [] }: { extraRoutes?: RouteObject[] } = {}) {
  const queryClient = createAppQueryClient({ retryDelay: () => 0 });

  const memoryRouter = createMemoryRouter(createAppRoutes(extraRoutes), { initialEntries: [startPath] });

  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={memoryRouter} />
    </QueryClientProvider>,
  );

  return { memoryRouter, queryClient, unmount };
}
