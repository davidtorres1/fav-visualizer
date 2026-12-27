import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { LoginRequest } from '@fav/shared';
import { ApiError } from '../../api/api-error.ts';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';

/**
 * Whether this browser has a live session. There are no user accounts, so a
 * yes or no is all there is to know (TD §3 "auth").
 */
export function useMe() {
  return useQuery({
    queryKey: queryKeys.isLoggedIn,
    queryFn: async ({ signal }) => {
      try {
        await apiFetch('/v1/auth/me', { signal });

        return true;
      } catch (requestError) {
        if (requestError instanceof ApiError && requestError.code === 'UNAUTHENTICATED') {
          return false;
        }

        throw requestError;
      }
    },
    // Asked once. After that, login, logout and any 401 keep it up to date.
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (loginRequest: LoginRequest) => apiFetch('/v1/auth/login', { method: 'POST', body: loginRequest }),
    onSuccess: () => {
      queryClient.setQueryData(queryKeys.isLoggedIn, true);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => apiFetch('/v1/auth/logout', { method: 'POST' }),
    onSuccess: () => {
      markLoggedOut(queryClient);
    },
  });
}

/** Sends every protected page to `/login` (see RequireAuth) and forgets what they loaded. */
export function markLoggedOut(queryClient: QueryClient) {
  queryClient.setQueryData(queryKeys.isLoggedIn, false);

  const [loggedInKey] = queryKeys.isLoggedIn;

  queryClient.removeQueries({ predicate: (cachedQuery) => cachedQuery.queryKey[0] !== loggedInKey });
}
