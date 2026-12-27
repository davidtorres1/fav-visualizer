import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useLogout } from '../features/auth/useMe.ts';
import { LiveBanner } from './LiveBanner.tsx';
import { ToastProvider } from './Toasts.tsx';

/** What every page behind the login shares. Pages join the navigation as they're built. */
export function AppShell() {
  const logoutMutation = useLogout();

  const { pathname } = useLocation();

  return (
    <>
      <header className="app-header">
        <Link to="/" className="app-name">
          fav-visualizer
        </Link>
        <nav className="app-nav" aria-label="Main">
          {/* The cards are the search too. */}
          <Link to="/" aria-current={['/', '/cards'].includes(pathname) ? 'page' : undefined}>
            Search
          </Link>
          <NavLink to="/graph">Map</NavLink>
          <NavLink to="/tags">Tags</NavLink>
          <NavLink to="/devices">Browsers</NavLink>
          <NavLink to="/cleanup">Cleanup</NavLink>
          <NavLink to="/trash">Trash</NavLink>
        </nav>
        {logoutMutation.isError && (
          <p role="alert" className="field-error">
            Couldn’t log out. {logoutMutation.error.message}
          </p>
        )}
        <button
          type="button"
          className="button button-quiet"
          disabled={logoutMutation.isPending}
          onClick={() => {
            logoutMutation.mutate();
          }}
        >
          Log out
        </button>
      </header>
      <ToastProvider otherNotices={<LiveBanner />}>
        <Outlet />
      </ToastProvider>
    </>
  );
}
