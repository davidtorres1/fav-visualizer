import assert from 'node:assert/strict';
import type { EventsResponse, SyncEvent } from '@fav/shared';
import type { App } from '../../src/app.ts';
import type { Clock } from '../../src/lib/clock.ts';
import { newId } from '../../src/lib/ids.ts';
import type { SeededDevice } from './seed.ts';

type EventOfType<EventType extends SyncEvent['type']> = Extract<SyncEvent, { type: EventType }>;

type EventFields<EventType extends SyncEvent['type']> = Partial<EventOfType<EventType>> & { nodeId: string };

/** A simulated browser that drives the real sync routes (TD §8 "Sync scenarios"). */
export function createSimDevice({ app, clock }: { app: App; clock: Clock }, { deviceToken }: SeededDevice) {
  const eventDefaults = () => ({ eventId: newId(), occurredAt: clock.now().toISOString() });

  const postEvents = (syncEvents: SyncEvent[]) =>
    app.inject({
      method: 'POST',
      url: '/v1/sync/events',
      headers: { authorization: `Bearer ${deviceToken}` },
      payload: { events: syncEvents },
    });

  return {
    created: (eventFields: EventFields<'created'> & { url: string }): SyncEvent => ({
      ...eventDefaults(),
      type: 'created',
      title: 'A bookmark',
      parentNodeId: '1',
      folderPath: ['Bookmarks bar'],
      dateAdded: clock.now().toISOString(),
      ...eventFields,
    }),
    changed: (eventFields: EventFields<'changed'>): SyncEvent => ({
      ...eventDefaults(),
      type: 'changed',
      ...eventFields,
    }),
    moved: (eventFields: EventFields<'moved'>): SyncEvent => ({
      ...eventDefaults(),
      type: 'moved',
      parentNodeId: '2',
      folderPath: ['Other bookmarks'],
      ...eventFields,
    }),
    removed: (eventFields: EventFields<'removed'>): SyncEvent => ({
      ...eventDefaults(),
      type: 'removed',
      ...eventFields,
    }),

    postEvents,

    async sendEvents(...syncEvents: SyncEvent[]): Promise<EventsResponse> {
      const eventsResponse = await postEvents(syncEvents);

      assert.equal(eventsResponse.statusCode, 200, eventsResponse.body);

      return eventsResponse.json<EventsResponse>();
    },
  };
}
