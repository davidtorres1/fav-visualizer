import { useEffect, useRef, type RefObject } from 'react';

/**
 * Focuses `targetRef` when a render removed the element that had the focus, so
 * that keyboard users don't start over at the top of the page.
 */
export function useFocusRescue(targetRef: RefObject<HTMLElement | null>) {
  const lastFocusedRef = useRef<Element | null>(null);

  useEffect(() => {
    const noteFocus = ({ target }: FocusEvent) => {
      lastFocusedRef.current = target as Element;
    };

    document.addEventListener('focusin', noteFocus);

    return () => {
      document.removeEventListener('focusin', noteFocus);
    };
  }, []);

  // After every render: any of them may be the one.
  useEffect(() => {
    if (document.activeElement !== document.body) {
      lastFocusedRef.current = document.activeElement;

      return;
    }

    if (lastFocusedRef.current && !lastFocusedRef.current.isConnected) {
      lastFocusedRef.current = null;

      // Scrolling is the user's: the change may be more rows at the end of a list.
      targetRef.current?.focus({ preventScroll: true });
    }
  });
}
