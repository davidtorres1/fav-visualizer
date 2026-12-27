import '../../styles/auth.css';
import { LoginRequest } from '@fav/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import { findFormErrors } from '../../lib/form-errors.ts';
import type { LoginRedirectState } from './RequireAuth.tsx';
import { useLogin, useMe } from './useMe.ts';

export function LoginPage() {
  const { data: isLoggedIn } = useMe();

  const redirectState = useLocation().state as LoginRedirectState | null;

  // Also what happens after a login: it sets isLoggedIn.
  if (isLoggedIn) {
    return <Navigate to={redirectState?.returnTo ?? '/'} replace />;
  }

  return (
    <main className="login">
      <div className="login-sheet">
        <h1 className="login-title">fav-visualizer</h1>
        <LoginForm />
      </div>
    </main>
  );
}

function LoginForm() {
  const [password, setPassword] = useState('');

  const [formError, setFormError] = useState<string | null>(null);

  const loginMutation = useLogin();

  const passwordInputRef = useRef<HTMLInputElement>(null);

  const passwordId = useId();

  const errorId = useId();

  const shownError = formError ?? loginMutation.error?.message;

  const submitLogin = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    const formErrors = findFormErrors(LoginRequest, { password }, { password: 'Enter the password.' });

    setFormError(formErrors?.password ?? null);

    if (formErrors) {
      loginMutation.reset();

      return;
    }

    loginMutation.mutate(
      { password },
      {
        // The disabled button drops the focus; put it where the fix is.
        onError: () => passwordInputRef.current?.focus(),
      },
    );
  };

  return (
    <form className="login-form" onSubmit={submitLogin} noValidate>
      <label htmlFor={passwordId}>Password</label>
      <input
        ref={passwordInputRef}
        id={passwordId}
        className="text-input"
        type="password"
        name="password"
        autoComplete="current-password"
        autoFocus
        value={password}
        onChange={(changeEvent) => {
          setPassword(changeEvent.target.value);
        }}
        aria-invalid={shownError !== undefined}
        aria-describedby={shownError === undefined ? undefined : errorId}
      />
      {shownError !== undefined && (
        <p id={errorId} role="alert" className="field-error">
          {shownError}
        </p>
      )}
      <button type="submit" className="button" disabled={loginMutation.isPending}>
        {loginMutation.isPending ? 'Logging in…' : 'Log in'}
      </button>
    </form>
  );
}
