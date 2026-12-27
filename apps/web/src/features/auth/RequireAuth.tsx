import { Navigate, Outlet, useLocation, type Location } from 'react-router';
import { useMe } from './useMe.ts';

/** Kept in the history entry of `/login`, to come back to after logging in. */
export interface LoginRedirectState {
  returnTo: Pick<Location, 'pathname' | 'search' | 'hash'>;
}

/** The parent route of every page that needs a session. */
export function RequireAuth() {
  const { data: isLoggedIn, error: meError } = useMe();

  const { pathname, search, hash } = useLocation();

  if (meError && isLoggedIn === undefined) {
    // Not "logged out" but "couldn't ask": the error boundary offers a retry.
    throw meError;
  }

  if (isLoggedIn === undefined) {
    return (
      <p role="status" className="notice appears-late">
        Connecting to the server…
      </p>
    );
  }

  if (!isLoggedIn) {
    const redirectState: LoginRedirectState = { returnTo: { pathname, search, hash } };

    return <Navigate to="/login" replace state={redirectState} />;
  }

  return <Outlet />;
}
