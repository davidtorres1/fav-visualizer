import assert from 'node:assert/strict';
import type {
  EventsResponse,
  OpResult,
  OpsResponse,
  SnapshotDoneResponse,
  SnapshotNode,
  SnapshotRequest,
  SyncEvent,
} from '@fav/shared';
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

  const postSnapshotPart = (snapshotPart: SnapshotRequest) =>
    app.inject({
      method: 'POST',
      url: '/v1/sync/snapshot',
      headers: { authorization: `Bearer ${deviceToken}` },
      payload: snapshotPart,
    });

  return {
    node: (nodeFields: Partial<SnapshotNode> & { nodeId: string; url: string }): SnapshotNode => ({
      title: 'A bookmark',
      parentNodeId: '1',
      folderPath: ['Bookmarks bar'],
      dateAdded: clock.now().toISOString(),
      ...nodeFields,
    }),

    postSnapshotPart,

    /** Sends a whole snapshot, in as many parts as the size asks for. */
    async sendSnapshot(snapshotNodes: SnapshotNode[], partSize = 2_000): Promise<SnapshotDoneResponse> {
      const snapshotId = newId();

      const totalParts = Math.max(1, Math.ceil(snapshotNodes.length / partSize));

      for (let part = 1; part < totalParts; part++) {
        const partNodes = snapshotNodes.slice((part - 1) * partSize, part * partSize);

        const partResponse = await postSnapshotPart({ snapshotId, part, totalParts, nodes: partNodes });

        assert.equal(partResponse.statusCode, 202, partResponse.body);
        assert.deepEqual(partResponse.json(), { received: partNodes.length });
      }

      const lastResponse = await postSnapshotPart({
        snapshotId,
        part: totalParts,
        totalParts,
        nodes: snapshotNodes.slice((totalParts - 1) * partSize),
      });

      assert.equal(lastResponse.statusCode, 200, lastResponse.body);

      return lastResponse.json<SnapshotDoneResponse>();
    },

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

    async pullOps(query: { after?: number; limit?: number } = {}): Promise<OpsResponse> {
      const opsResponse = await app.inject({
        method: 'GET',
        url: '/v1/sync/ops',
        query: Object.fromEntries(Object.entries(query).map(([name, value]) => [name, String(value)])),
        headers: { authorization: `Bearer ${deviceToken}` },
      });

      assert.equal(opsResponse.statusCode, 200, opsResponse.body);

      return opsResponse.json<OpsResponse>();
    },

    async ackOps(...opResults: OpResult[]) {
      const ackResponse = await app.inject({
        method: 'POST',
        url: '/v1/sync/ops/ack',
        headers: { authorization: `Bearer ${deviceToken}` },
        payload: { results: opResults },
      });

      assert.equal(ackResponse.statusCode, 204, ackResponse.body);
    },

    postEvents,

    async sendEvents(...syncEvents: SyncEvent[]): Promise<EventsResponse> {
      const eventsResponse = await postEvents(syncEvents);

      assert.equal(eventsResponse.statusCode, 200, eventsResponse.body);

      return eventsResponse.json<EventsResponse>();
    },
  };
}
