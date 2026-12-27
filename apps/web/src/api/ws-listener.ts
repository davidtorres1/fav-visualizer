import type { ServerMessage, TaggingStatus, WsTicketResponse } from '@fav/shared';
import { keepLiveSocket } from '@fav/shared/live-socket';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { ApiError } from './api-error.ts';
import { apiFetch } from './client.ts';
import { queryKeys } from './query-keys.ts';

/** Messages this close together cause one round of requests. */
const COLLECT_FOR_MS = 200;

export interface LiveUpdatesOptions {
  queryClient: QueryClient;
  /** Whether changes arrive on their own. Not called before the first success or failure. */
  onLiveChange: (isLive: boolean) => void;
  /** The session ended somewhere else. */
  onUnauthenticated: () => void;
}

/** Loads what's on screen again when the server says it changed (TD §7 "Web app"). Returns what stops it. */
export function startLiveUpdates({ queryClient, onLiveChange, onUnauthenticated }: LiveUpdatesOptions): () => void {
  const refresher = createRefresher(queryClient);

  const liveSocket = keepLiveSocket({
    apiOrigin: window.location.origin,
    fetchTicket: async () => {
      try {
        return (await apiFetch<WsTicketResponse>('/v1/ws-ticket', { method: 'POST' })).ticket;
      } catch (ticketError) {
        if (ticketError instanceof ApiError && ticketError.code === 'UNAUTHENTICATED') {
          onUnauthenticated();

          return null;
        }

        throw ticketError;
      }
    },
    onOpen: () => {
      onLiveChange(true);

      // Anything may have changed since it was loaded.
      refresher.refresh([
        queryKeys.bookmarkLists,
        queryKeys.bookmarks,
        queryKeys.folders,
        queryKeys.tags,
        queryKeys.taggingStatus,
        queryKeys.devices,
        queryKeys.sources,
        queryKeys.cleanup,
      ]);
    },
    onMessage: (serverMessage) => {
      if (serverMessage.type === 'tagging_progress') {
        showProgress(queryClient, serverMessage);
      }

      refresher.refresh(listAffectedKeys(serverMessage));
    },
    onLost: () => {
      onLiveChange(false);
    },
  });

  const retryWhenOnline = () => {
    liveSocket.retryNow();
  };

  const retryWhenVisible = () => {
    if (document.visibilityState === 'visible') {
      liveSocket.retryNow();
    }
  };

  window.addEventListener('online', retryWhenOnline);
  document.addEventListener('visibilitychange', retryWhenVisible);

  return () => {
    window.removeEventListener('online', retryWhenOnline);
    document.removeEventListener('visibilitychange', retryWhenVisible);

    liveSocket.close();

    refresher.stop();
  };
}

/** What the message says is all that changed, so there's nothing to load. */
function showProgress(queryClient: QueryClient, { pending, done }: { pending: number; done: number }) {
  queryClient.setQueryData<TaggingStatus>(
    queryKeys.taggingStatus,
    (taggingStatus) => taggingStatus && { ...taggingStatus, pending, done, running: pending > 0 },
  );
}

/** Partial keys: each stands for every query that starts with it. */
function listAffectedKeys(serverMessage: ServerMessage): QueryKey[] {
  switch (serverMessage.type) {
    case 'bookmarks_changed':
      return [
        queryKeys.bookmarkLists,
        queryKeys.folders,
        // How often each is used, and those that the AI made.
        queryKeys.tags,
        queryKeys.cleanup,
        // How many each has.
        queryKeys.sources,
        // Without ids, any may have changed.
        ...(serverMessage.ids.length === 0 ? [queryKeys.bookmarks] : serverMessage.ids.map(queryKeys.bookmark)),
      ];
    case 'devices_changed':
      // Folders and the copies of a bookmark are listed under the name of their source.
      return [queryKeys.devices, queryKeys.sources, queryKeys.folders, queryKeys.bookmarks];
    default:
      return [];
  }
}

/**
 * Requests that are on their way may bring what was there before the change, and
 * count as fresh once they arrive. So they end first.
 */
async function loadAgain(queryClient: QueryClient, queryKey: QueryKey) {
  const loadingQueries = queryClient.getQueryCache().findAll({ queryKey, fetchStatus: 'fetching' });

  for (const { promise: runningRequest } of loadingQueries) {
    // Whoever asked for it deals with its error.
    await runningRequest?.catch(() => undefined);
  }

  await queryClient.invalidateQueries({ queryKey });
}

/**
 * One round at a time. While a browser sends thousands of bookmarks, each message
 * would otherwise cancel the requests of the one before, and nothing would ever load.
 */
function createRefresher(queryClient: QueryClient) {
  const waitingKeys = new Map<string, QueryKey>();

  let isRefreshing = false;

  let isStopped = false;

  async function refreshWaiting() {
    isRefreshing = true;

    while (waitingKeys.size > 0 && !isStopped) {
      await new Promise((resolve) => setTimeout(resolve, COLLECT_FOR_MS));

      const affectedKeys = [...waitingKeys.values()];

      waitingKeys.clear();

      if (!isStopped) {
        await Promise.all(affectedKeys.map((queryKey) => loadAgain(queryClient, queryKey)));
      }
    }

    isRefreshing = false;
  }

  return {
    refresh(affectedKeys: QueryKey[]) {
      for (const affectedKey of affectedKeys) {
        waitingKeys.set(JSON.stringify(affectedKey), affectedKey);
      }

      if (!isRefreshing) {
        void refreshWaiting();
      }
    },

    stop() {
      isStopped = true;
    },
  };
}
