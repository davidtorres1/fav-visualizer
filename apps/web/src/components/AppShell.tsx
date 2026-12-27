import { Link, NavLink, Outlet } from 'react-router';
import { useLogout } from '../features/auth/useMe.ts';

/** What every page behind the login shares. Navigation joins it in task 3.5. */
export function AppShell() {
  const logoutMutation = useLogout();

  return (
    <>
      <header className="app-header">
        <Link to="/" className="app-name">
          fav-visualizer
        </Link>
        <nav className="app-nav" aria-label="Main">
          <NavLink to="/devices">Browsers</NavLink>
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
      <main>
        <Outlet />
      </main>
    </>
  );
}
