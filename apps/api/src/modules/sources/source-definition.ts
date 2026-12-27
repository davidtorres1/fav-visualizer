import type { SourceKind } from '@fav/shared';
import type { TSchema } from 'typebox';

/** A change the app can make at a source. */
export type SourceWriteAction = 'create' | 'remove' | 'updateTitle';

/** Everything that differs between kinds of sources (TD §3.2). */
export interface SourceDefinition<Kind extends SourceKind> {
  kind: Kind;
  /** What the app may change at the source. Ops are only queued for allowed actions. */
  writes: Record<SourceWriteAction, boolean>;
  /** Validates `placements.metadata` for this kind. */
  metadata: TSchema;
  /** URLs that belong to this source, wherever they were saved. */
  ownsUrl?(normalizedKey: string): boolean;
  /** False when plain HTTP can't see the source's pages. */
  linkCheck: boolean;
}

/** One definition per kind: a missing one doesn't compile. */
export type SourceDefinitions = { [Kind in SourceKind]: SourceDefinition<Kind> };
