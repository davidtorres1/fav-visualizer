import { Link, NavLink, Outlet } from 'react-router';
import { useLogout } from '../features/auth/useMe.ts';
import { LiveBanner } from './LiveBanner.tsx';
import { ToastProvider } from './Toasts.tsx';

/** What every page behind the login shares. Pages join the navigation as they're built. */
export function AppShell() {
  const logoutMutation = useLogout();

  return (
    <>
      <header className="app-header">
        <Link to="/" className="app-name">
          fav-visualizer
        </Link>
        <nav className="app-nav" aria-label="Main">
          <NavLink to="/" end>
            Search
          </NavLink>
          <NavLink to="/devices">Browsers</NavLink>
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
