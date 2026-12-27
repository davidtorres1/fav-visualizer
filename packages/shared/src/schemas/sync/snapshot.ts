import { Type, type Static } from 'typebox';
import { DateTime, Title, Uuid } from '../common.ts';
import { BrowserUrl, FolderPath, NodeId } from './nodes.ts';

export const MAX_SNAPSHOT_NODES = 2_000;

export const SnapshotNode = Type.Object(
  {
    nodeId: NodeId,
    parentNodeId: NodeId,
    url: BrowserUrl,
    title: Title,
    folderPath: FolderPath,
    dateAdded: DateTime,
  },
  { additionalProperties: false },
);
export type SnapshotNode = Static<typeof SnapshotNode>;

/**
 * `POST /v1/sync/snapshot`: one part of every bookmark in a browser. Parts are
 * numbered from 1 and share a `snapshotId`; the last one triggers the reconcile.
 */
export const SnapshotRequest = Type.Object(
  {
    snapshotId: Uuid,
    part: Type.Integer({ minimum: 1, maximum: 1_000 }),
    totalParts: Type.Integer({ minimum: 1, maximum: 1_000 }),
    /** The browser's fav-visualizer folder, once the extension has created it. */
    appFolderNodeId: Type.Optional(NodeId),
    nodes: Type.Array(SnapshotNode, { maxItems: MAX_SNAPSHOT_NODES }),
  },
  { additionalProperties: false },
);
export type SnapshotRequest = Static<typeof SnapshotRequest>;

/** 202, for every part before the last: how many of its nodes are stored. */
export const SnapshotPartResponse = Type.Object(
  { received: Type.Integer({ minimum: 0 }) },
  { additionalProperties: false },
);
export type SnapshotPartResponse = Static<typeof SnapshotPartResponse>;

/** 200, for the last part: what the reconcile changed. */
export const SnapshotDoneResponse = Type.Object(
  {
    created: Type.Integer({ minimum: 0 }),
    updated: Type.Integer({ minimum: 0 }),
    removed: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type SnapshotDoneResponse = Static<typeof SnapshotDoneResponse>;
