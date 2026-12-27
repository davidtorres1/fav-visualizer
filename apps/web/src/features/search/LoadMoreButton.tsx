import { useEffect, useRef } from 'react';

interface LoadMoreButtonProps {
  isLoading: boolean;
  /** Stops the automatic loading, so that a failing server isn't asked over and over. */
  errorMessage: string | undefined;
  onLoadMore: () => void;
}

/** Loads the next page when it comes near the screen. Also a button, for when that doesn't happen. */
export function LoadMoreButton({ isLoading, errorMessage, onLoadMore }: LoadMoreButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);

  const isAutomatic = !isLoading && errorMessage === undefined;

  useEffect(() => {
    if (!isAutomatic || !buttonRef.current) {
      return;
    }

    const visibilityObserver = new IntersectionObserver(
      (observedEntries) => {
        if (observedEntries.some((observedEntry) => observedEntry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '600px' },
    );

    visibilityObserver.observe(buttonRef.current);

    return () => {
      visibilityObserver.disconnect();
    };
  }, [isAutomatic, onLoadMore]);

  return (
    <div className="load-more">
      {errorMessage !== undefined && (
        <p role="alert" className="field-error">
          Couldn’t load more. {errorMessage}
        </p>
      )}
      <button
        ref={buttonRef}
        type="button"
        className="button button-quiet"
        // Not `disabled`, which would drop the focus.
        aria-disabled={isLoading}
        onClick={() => {
          if (!isLoading) {
            onLoadMore();
          }
        }}
      >
        {isLoading ? 'Loading…' : errorMessage === undefined ? 'Load more' : 'Try again'}
      </button>
    </div>
  );
}
