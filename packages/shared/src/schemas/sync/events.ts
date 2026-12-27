import { Type, type Static } from 'typebox';
import { DateTime, Title, Uuid } from '../common.ts';
import { BrowserUrl, FolderPath, NodeId } from './nodes.ts';

export const MAX_EVENTS_PER_BATCH = 500;

const eventBase = {
  /** Made by the extension. Resending an event with the same id has no effect. */
  eventId: Uuid,
  nodeId: NodeId,
  occurredAt: DateTime,
};

export const CreatedEvent = Type.Object(
  {
    ...eventBase,
    type: Type.Literal('created'),
    url: BrowserUrl,
    title: Title,
    parentNodeId: NodeId,
    folderPath: FolderPath,
    dateAdded: DateTime,
    /** The `create` op this node came from, when the app itself caused it (echo guard). */
    originOpId: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

export const ChangedEvent = Type.Object(
  {
    ...eventBase,
    type: Type.Literal('changed'),
    url: Type.Optional(BrowserUrl),
    title: Type.Optional(Title),
    // Where it is, for a node the server doesn't have: one whose URL couldn't be
    // synced until this change. Ignored for any other.
    parentNodeId: Type.Optional(NodeId),
    folderPath: Type.Optional(FolderPath),
    dateAdded: Type.Optional(DateTime),
  },
  { additionalProperties: false },
);

export const MovedEvent = Type.Object(
  {
    ...eventBase,
    type: Type.Literal('moved'),
    parentNodeId: NodeId,
    folderPath: FolderPath,
  },
  { additionalProperties: false },
);

export const RemovedEvent = Type.Object(
  { ...eventBase, type: Type.Literal('removed') },
  { additionalProperties: false },
);

/** One bookmark change in a browser (TD §3.1). Folders are never sent, only their bookmarks. */
export const SyncEvent = Type.Union([CreatedEvent, ChangedEvent, MovedEvent, RemovedEvent]);
export type SyncEvent = Static<typeof SyncEvent>;

/** `POST /v1/sync/events`, oldest first. */
export const EventsRequest = Type.Object(
  { events: Type.Array(SyncEvent, { maxItems: MAX_EVENTS_PER_BATCH }) },
  { additionalProperties: false },
);
export type EventsRequest = Static<typeof EventsRequest>;

export const EventsResponse = Type.Object(
  { accepted: Type.Integer({ minimum: 0 }), duplicates: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);
export type EventsResponse = Static<typeof EventsResponse>;
