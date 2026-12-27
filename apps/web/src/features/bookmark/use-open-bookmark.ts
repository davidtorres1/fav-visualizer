import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { useChangeUrlParams } from '../../lib/use-change-url-params.ts';

const OPENED_HERE = { isPanelOpenedHere: true };

/** Which bookmark the panel shows. It's in the URL as `?id=`, so that Back closes the panel. */
export function useOpenBookmark() {
  const [searchParams] = useSearchParams();

  const changeUrlParams = useChangeUrlParams();

  const { state: locationState } = useLocation() as { state: Partial<typeof OPENED_HERE> | null };

  const navigate = useNavigate();

  const isPanelOpenedHere = locationState?.isPanelOpenedHere === true;

  const openBookmark = useCallback(
    (bookmarkId: string) => {
      changeUrlParams(
        (urlParams) => {
          urlParams.set('id', bookmarkId);
        },
        { state: OPENED_HERE },
      );
    },
    [changeUrlParams],
  );

  const openBookmarkId = searchParams.get('id') || null;

  /** Going back takes a moment, in which a second Escape would go back once more. */
  const isClosingRef = useRef(false);

  useEffect(() => {
    isClosingRef.current = false;
  }, [openBookmarkId]);

  const closeBookmark = useCallback(() => {
    if (isClosingRef.current) {
      return;
    }

    isClosingRef.current = true;

    // Undoes the opening, instead of leaving a Back that seems to do nothing.
    if (isPanelOpenedHere) {
      void navigate(-1);

      return;
    }

    changeUrlParams(
      (urlParams) => {
        urlParams.delete('id');
      },
      { replace: true },
    );
  }, [isPanelOpenedHere, navigate, changeUrlParams]);

  return { openBookmarkId, openBookmark, closeBookmark };
}
