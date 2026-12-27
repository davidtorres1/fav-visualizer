import { useEffect, useRef, type RefObject } from 'react';

/**
 * Focuses `targetRef` when a change of `trigger` removed the element that had
 * the focus, so that keyboard users don't start over at the top of the page.
 */
export function useFocusRescue(targetRef: RefObject<HTMLElement | null>, trigger: unknown) {
  const previousTriggerRef = useRef(trigger);

  useEffect(() => {
    if (previousTriggerRef.current !== trigger && document.activeElement === document.body) {
      targetRef.current?.focus();
    }

    previousTriggerRef.current = trigger;
  }, [targetRef, trigger]);
}
