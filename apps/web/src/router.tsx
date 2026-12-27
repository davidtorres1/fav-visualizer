import { createBrowserRouter, Link, Outlet, type RouteObject } from 'react-router';
import { RouteErrorBoundary } from './components/ErrorBoundary.tsx';
import { HomePage } from './features/home/HomePage.tsx';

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

export const appRoutes: RouteObject[] = [
  {
    element: <RouteOutlet />,
    children: [
      { index: true, element: <HomePage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(appRoutes);
