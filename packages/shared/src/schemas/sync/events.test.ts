import { testSchemaCases } from '../../../test/schema-cases.ts';
import { EventsRequest, EventsResponse, SyncEvent } from './events.ts';

const eventBase = {
  eventId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc',
  nodeId: '42',
  occurredAt: '2026-12-21T10:00:00Z',
};

const createdEvent = {
  ...eventBase,
  type: 'created',
  url: 'https://example.com/a',
  title: 'A',
  parentNodeId: '1',
  folderPath: ['Bookmarks bar'],
  dateAdded: '2026-12-21T10:00:00Z',
};

const movedEvent = { ...eventBase, type: 'moved', parentNodeId: '2', folderPath: ['Other bookmarks'] };

const removedEvent = { ...eventBase, type: 'removed' };

testSchemaCases([
  {
    name: 'SyncEvent',
    schema: SyncEvent,
    valid: [
      createdEvent,
      { ...createdEvent, originOpId: 7 },
      { ...createdEvent, url: 'javascript:alert("not a valid URI")' },
      { ...eventBase, type: 'changed', title: 'New title' },
      { ...eventBase, type: 'changed', url: 'https://example.com/b' },
      movedEvent,
      removedEvent,
    ],
    invalid: {
      'created without url': { ...createdEvent, url: undefined },
      'created without dateAdded': { ...createdEvent, dateAdded: undefined },
      'an eventId that is not a uuid': { ...createdEvent, eventId: '7' },
      'moved without folderPath': { ...movedEvent, folderPath: undefined },
      'removed with fields of another type': { ...removedEvent, url: 'https://example.com/a' },
      'an unknown type': { ...removedEvent, type: 'reordered' },
      'a missing eventId': { ...removedEvent, eventId: undefined },
      'an op id of 0': { ...createdEvent, originOpId: 0 },
    },
  },
  {
    name: 'EventsRequest',
    schema: EventsRequest,
    valid: [{ events: [] }, { events: Array.from({ length: 500 }, () => removedEvent) }],
    invalid: { '501 events': { events: Array.from({ length: 501 }, () => removedEvent) } },
  },
  {
    name: 'EventsResponse',
    schema: EventsResponse,
    valid: [{ accepted: 3, duplicates: 1 }],
    invalid: { 'a missing count': { accepted: 3 } },
  },
]);
