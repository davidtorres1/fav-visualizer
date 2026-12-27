import type { Db } from '../../db/client.ts';
import { chunkList } from '../../lib/chunk-list.ts';

export const REALTIME_CHANNEL = 'fav_events';

/** What API processes and the worker tell every hub. Never sent to a client as it is. */
export type RealtimeEvent =
  | { type: 'ops_available'; deviceIds: string[] }
  /** Without ids: too many to list, or not known which. */
  | { type: 'bookmarks_changed'; ids: string[] }
  | { type: 'devices_changed' }
  | { type: 'tagging_progress'; pending: number; done: number }
  /** The sockets of this browser or login have to close. */
  | { type: 'device_revoked'; deviceId: string }
  | { type: 'session_ended'; sessionHash: string };

/** PostgreSQL refuses payloads of 8,000 bytes, and the transaction with them. */
export const MAX_LISTED_IDS = 150;

export type Notifier = ReturnType<typeof createNotifier>;

/** Announces changes. Inside a transaction, only once it commits. */
export function createNotifier() {
  return {
    async notify(transaction: Db, realtimeEvent: RealtimeEvent) {
      for (const sentEvent of fitPayloads(realtimeEvent)) {
        await transaction`select pg_notify(${REALTIME_CHANNEL}, ${JSON.stringify(sentEvent)})`;
      }
    },
  };
}

function fitPayloads(realtimeEvent: RealtimeEvent): RealtimeEvent[] {
  if (realtimeEvent.type === 'bookmarks_changed' && realtimeEvent.ids.length > MAX_LISTED_IDS) {
    return [{ ...realtimeEvent, ids: [] }];
  }

  // Every browser has to be named, so these take several.
  if (realtimeEvent.type === 'ops_available') {
    return chunkList(realtimeEvent.deviceIds, MAX_LISTED_IDS).map((deviceIds) => ({ ...realtimeEvent, deviceIds }));
  }

  return [realtimeEvent];
}
