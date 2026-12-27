import { Type, type Static } from 'typebox';
import { DateTime, Uuid } from '../common.ts';
import { SourceKind } from '../sources/kinds.ts';

/** Where bookmarks come from: a paired browser, or an account on a site. */
export const Source = Type.Object(
  {
    id: Uuid,
    kind: SourceKind,
    name: Type.String(),
    /** Only of a browser. */
    deviceId: Type.Optional(Uuid),
    /** Only of an account, without the `@`. */
    accountHandle: Type.Optional(Type.String()),
    /** How many copies of bookmarks it has. Those of bookmarks in the trash don't count. */
    placements: Type.Integer({ minimum: 0 }),
    lastSyncedAt: Type.Optional(DateTime),
    /** The last time its whole list was read, which is what finds removals. */
    lastFullSyncAt: Type.Optional(DateTime),
  },
  { additionalProperties: false },
);
export type Source = Static<typeof Source>;

export const SourceList = Type.Object({ items: Type.Array(Source) }, { additionalProperties: false });
export type SourceList = Static<typeof SourceList>;
