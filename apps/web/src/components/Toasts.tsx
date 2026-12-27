import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFocusRescue } from '../lib/use-focus-rescue.ts';

const SHOWN_FOR_MS = 10_000;

export interface ToastMessage {
  text: string;
  /** Something went wrong, so it's read aloud at once. */
  isProblem?: boolean;
  action?: { label: string; run: () => void };
}

type ShowToast = (toastMessage: ToastMessage) => void;

const ToastContext = createContext<ShowToast | null>(null);

/** Shows a short message at the bottom of the window. A new one replaces it. */
export function useShowToast(): ShowToast {
  const showToast = use(ToastContext);

  if (!showToast) {
    throw new Error('There is no ToastProvider above this component.');
  }

  return showToast;
}

interface ToastProviderProps {
  /** What else is shown at the edge of the window, next to the toast. */
  otherNotices?: ReactNode;
  children: ReactNode;
}

/** Around the page, as its `main` element. */
export function ToastProvider({ otherNotices, children }: ToastProviderProps) {
  const [shownToast, setShownToast] = useState<{ toastId: number; toastMessage: ToastMessage } | null>(null);

  const lastToastIdRef = useRef(0);

  const showToast = useCallback((toastMessage: ToastMessage) => {
    setShownToast({ toastId: ++lastToastIdRef.current, toastMessage });
  }, []);

  const hideToast = useCallback(() => {
    setShownToast(null);
  }, []);

  const mainRef = useRef<HTMLElement>(null);

  // A toast goes away when it's used.
  useFocusRescue(mainRef);

  const toast = useMemo(
    () =>
      shownToast && <Toast key={shownToast.toastId} toastMessage={shownToast.toastMessage} onHide={hideToast} />,
    [shownToast, hideToast],
  );

  return (
    <ToastContext value={showToast}>
      {/* Before the page, so that the keyboard gets there in time: a list can be long. */}
      <div className="notices">
        {otherNotices}
        {/* Always there, so that screen readers notice what appears in it. */}
        <div aria-live="polite">{toast}</div>
      </div>
      <main ref={mainRef} tabIndex={-1}>
        {children}
      </main>
    </ToastContext>
  );
}

function Toast({ toastMessage, onHide }: { toastMessage: ToastMessage; onHide: () => void }) {
  const { text, isProblem = false, action } = toastMessage;

  const [hasMouse, setHasMouse] = useState(false);

  const [hasFocus, setHasFocus] = useState(false);

  /** Someone is about to use it. */
  const isHeld = hasMouse || hasFocus;

  useEffect(() => {
    if (isHeld) {
      return;
    }

    const hideTimer = setTimeout(onHide, SHOWN_FOR_MS);

    return () => {
      clearTimeout(hideTimer);
    };
  }, [isHeld, onHide]);

  return (
    <div
      className="toast"
      // Not `onMouseEnter`, which doesn't fire when it appears under the mouse.
      onMouseOver={() => {
        setHasMouse(true);
      }}
      onMouseLeave={() => {
        setHasMouse(false);
      }}
      onFocus={() => {
        setHasFocus(true);
      }}
      onBlur={() => {
        setHasFocus(false);
      }}
    >
      <p role={isProblem ? 'alert' : undefined}>{text}</p>
      {action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            onHide();

            action.run();
          }}
        >
          {action.label}
        </button>
      )}
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={onHide}>
        ×
      </button>
    </div>
  );
}
