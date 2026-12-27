import { use, useCallback } from 'react';
import { UNSAFE_DataRouterContext, useNavigate, type NavigateOptions } from 'react-router';

/**
 * Changes the query of the current page. Unlike `setSearchParams`, which starts
 * from the last render, this starts from where the router is now: a click right
 * after typing would otherwise undo the search, or the other way round.
 */
export function useChangeUrlParams() {
  const { router } = use(UNSAFE_DataRouterContext)!;

  const navigate = useNavigate();

  return useCallback(
    (changeParams: (urlParams: URLSearchParams) => void, navigateOptions?: NavigateOptions) => {
      const urlParams = new URLSearchParams(router.state.location.search);

      changeParams(urlParams);

      void navigate({ search: urlParams.toString() }, navigateOptions);
    },
    [router, navigate],
  );
}
