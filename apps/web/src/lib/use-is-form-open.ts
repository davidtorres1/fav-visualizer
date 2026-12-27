import { useEffect, useRef } from 'react';

/** Whether the form that uses this is still there, which then shows the problem itself. */
export function useIsFormOpen() {
  const isFormOpenRef = useRef(false);

  useEffect(() => {
    isFormOpenRef.current = true;

    return () => {
      isFormOpenRef.current = false;
    };
  }, []);

  return isFormOpenRef;
}
