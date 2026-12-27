import { QueryErrorResetBoundary } from '@tanstack/react-query';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { ApiError } from '../api/api-error.ts';

/** Catches what a route's page throws, so the rest of the app keeps working (TD §7). */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();

  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorCatcher pathname={pathname} onRetry={reset}>
          {children}
        </ErrorCatcher>
      )}
    </QueryErrorResetBoundary>
  );
}

interface ErrorCatcherProps {
  pathname: string;
  onRetry: () => void;
  children: ReactNode;
}

interface ErrorCatcherState {
  /** Where the error happened, if there is one. */
  pathname: string;
  caughtError: unknown;
  hasError: boolean;
}

// React still has no hook for this: an error boundary must be a class.
class ErrorCatcher extends Component<ErrorCatcherProps, ErrorCatcherState> {
  override state: ErrorCatcherState = { pathname: this.props.pathname, caughtError: null, hasError: false };

  /** Navigating away clears the error. Not with a `key`: the header and the live updates would start over too. */
  static getDerivedStateFromProps(
    { pathname }: ErrorCatcherProps,
    catcherState: ErrorCatcherState,
  ): ErrorCatcherState | null {
    return pathname === catcherState.pathname ? null : { pathname, caughtError: null, hasError: false };
  }

  static getDerivedStateFromError(caughtError: unknown): Partial<ErrorCatcherState> {
    return { caughtError, hasError: true };
  }

  override componentDidCatch(caughtError: unknown, errorInfo: ErrorInfo) {
    console.error('A page crashed', caughtError, errorInfo.componentStack);
  }

  retry = () => {
    // Lets failed queries run again before the page renders again.
    this.props.onRetry();

    this.setState({ caughtError: null, hasError: false });
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return <ErrorFallback caughtError={this.state.caughtError} onRetry={this.retry} />;
  }
}

function ErrorFallback({ caughtError, onRetry }: { caughtError: unknown; onRetry: () => void }) {
  const apiError = caughtError instanceof ApiError ? caughtError : null;

  return (
    <section role="alert" className="notice">
      <h1 className="notice-title">This page couldn’t load</h1>
      <p>{apiError?.message ?? 'Something in the page failed. Trying again may fix it.'}</p>
      {apiError?.requestId && (
        <p className="notice-detail">
          Request id: <code>{apiError.requestId}</code>
        </p>
      )}
      <button type="button" className="button" onClick={onRetry}>
        Try again
      </button>
    </section>
  );
}
