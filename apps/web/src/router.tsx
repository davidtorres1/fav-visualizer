import { Link, Outlet, type RouteObject } from 'react-router';
import { AppShell } from './components/AppShell.tsx';
import { RouteErrorBoundary } from './components/ErrorBoundary.tsx';
import { LoginPage } from './features/auth/LoginPage.tsx';
import { RequireAuth } from './features/auth/RequireAuth.tsx';
import { CardsPage } from './features/cards/CardsPage.tsx';
import { CleanupPage } from './features/cleanup/CleanupPage.tsx';
import { GraphPage } from './features/graph/GraphPage.tsx';
import { SearchPage } from './features/search/SearchPage.tsx';
import { SourcesPage } from './features/sources/SourcesPage.tsx';
import { TagsPage } from './features/tags/TagsPage.tsx';
import { TrashPage } from './features/trash/TrashPage.tsx';

function RouteOutlet() {
  return (
    <RouteErrorBoundary>
      <Outlet />
    </RouteErrorBoundary>
  );
}

function NotFoundPage() {
  return (
    <section className="notice">
      <h1 className="notice-title">Page not found</h1>
      <p>Nothing lives at this address.</p>
      <Link to="/">Go to the start page</Link>
    </section>
  );
}

/** `extraRoutes` join the protected pages; tests use them for probe pages. */
export function createAppRoutes(extraRoutes: RouteObject[] = []): RouteObject[] {
  return [
    {
      element: <RouteOutlet />,
      children: [
        { path: '/login', element: <LoginPage /> },
        {
          element: <RequireAuth />,
          children: [
            {
              element: <AppShell />,
              children: [
                {
                  // Its own boundary, so the header stays when a page fails.
                  element: <RouteOutlet />,
                  children: [
                    { index: true, element: <SearchPage /> },
                    { path: 'cards', element: <CardsPage /> },
                    { path: 'cleanup', element: <CleanupPage /> },
                    { path: 'graph', element: <GraphPage /> },
                    { path: 'devices', element: <SourcesPage /> },
                    { path: 'tags', element: <TagsPage /> },
                    { path: 'trash', element: <TrashPage /> },
                    ...extraRoutes,
                    { path: '*', element: <NotFoundPage /> },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ];
}
