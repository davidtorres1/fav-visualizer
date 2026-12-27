import type { Db } from '../../db/client.ts';

export const REALTIME_CHANNEL = 'fav_events';

/** What API processes and the worker tell every hub. Never sent to a client as it is. */
export type RealtimeEvent =
  | { type: 'ops_available'; deviceIds: string[] }
  /** Without ids: too many to list, or not known which. */
  | { type: 'bookmarks_changed'; ids: string[] }
  | { type: 'devices_changed' }
  /** The sockets of this browser or login have to close. */
  | { type: 'device_revoked'; deviceId: string }
  | { type: 'session_ended'; sessionHash: string };

/** PostgreSQL refuses payloads of 8,000 bytes, and the transaction with them. */
const MAX_LISTED_IDS = 150;

export type Notifier = ReturnType<typeof createNotifier>;

/** Announces changes. Inside a transaction, only once it commits. */
export function createNotifier() {
  return {
    async notify(transaction: Db, realtimeEvent: RealtimeEvent) {
      const sentEvent =
        realtimeEvent.type === 'bookmarks_changed' && realtimeEvent.ids.length > MAX_LISTED_IDS
          ? { ...realtimeEvent, ids: [] }
          : realtimeEvent;

      await transaction`select pg_notify(${REALTIME_CHANNEL}, ${JSON.stringify(sentEvent)})`;
    },
  };
}
