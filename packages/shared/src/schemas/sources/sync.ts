import { Type, type Static } from 'typebox';
import { Uuid } from '../common.ts';
import type { SourceKind } from './kinds.ts';
import { XHandle, XId, XPost } from './x.ts';

export const MAX_SOURCE_ITEMS = 200;

export const XSyncBatch = Type.Object(
  {
    kind: Type.Literal('x'),
    /** The same for every batch of a run. */
    runId: Uuid,
    account: Type.Object({ id: XId, handle: XHandle }, { additionalProperties: false }),
    /** The latest saved first. */
    items: Type.Array(XPost, { maxItems: MAX_SOURCE_ITEMS }),
    /** The run's last batch. */
    final: Type.Boolean(),
    /** The run read the whole list, so what it didn't see isn't there anymore. */
    reachedEnd: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type XSyncBatch = Static<typeof XSyncBatch>;

/** `POST /v1/sources/sync`: a part of what a read-only source has. One variant per kind. */
export const SourceSyncBatch = Type.Union([XSyncBatch]);
export type SourceSyncBatch = Static<typeof SourceSyncBatch>;

/** The kinds that sync in batches. */
export type ReadOnlySourceKind = SourceSyncBatch['kind'];

/** Never for a kind that doesn't sync in batches. */
export type SourceItem<Kind extends SourceKind> = Extract<SourceSyncBatch, { kind: Kind }>['items'][number];

/** `removed` is only more than 0 for the last batch of a complete run. */
export const SourceSyncResponse = Type.Object(
  {
    created: Type.Integer({ minimum: 0 }),
    updated: Type.Integer({ minimum: 0 }),
    removed: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type SourceSyncResponse = Static<typeof SourceSyncResponse>;
