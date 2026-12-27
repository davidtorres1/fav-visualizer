import type { Placement, ReadOnlySourceKind, SourceItem, SourceKind } from '@fav/shared';
import type { TSchema } from 'typebox';

/** A change the app can make at a source. */
export type SourceWriteAction = 'create' | 'remove' | 'updateTitle';

/** What an item says about its page, so that nothing has to be fetched. */
export interface SourceContent {
  /** All of it. What's stored may be cut. */
  text: string;
  imageUrl: string | null;
  siteName: string;
}

/** An item of a read-only source, ready to be stored. */
export interface PlacementInput {
  /** Unique within its source. */
  externalId: string;
  url: string;
  title: string;
  metadata: Record<string, unknown>;
  content: SourceContent;
}

/** A stored copy of a bookmark, whatever its kind. */
export interface StoredPlacement {
  sourceId: string;
  sourceName: string;
  externalId: string;
  folderPath: string[];
  url: string;
  title: string;
  metadata: unknown;
}

interface BaseDefinition<Kind extends SourceKind> {
  kind: Kind;
  /** What the app may change at the source. Ops are only queued for allowed actions. */
  writes: Record<SourceWriteAction, boolean>;
  /** Validates `placements.metadata` for this kind. */
  metadata: TSchema;
  /** URLs that belong to this source, wherever they were saved. */
  ownsUrl?(normalizedKey: string): boolean;
  /** False when plain HTTP can't see the source's pages. */
  linkCheck: boolean;
  /** A copy as the bookmark's details show it. */
  showPlacement(storedPlacement: StoredPlacement): Extract<Placement, { kind: Kind }>;
}

/** What a kind that syncs in batches also has. */
interface BatchDefinition<Kind extends ReadOnlySourceKind> {
  /** What the app calls the source of this account. */
  nameSource: (accountHandle: string) => string;
  toPlacement: (sourceItem: SourceItem<Kind>) => PlacementInput;
}

/** Everything that differs between kinds of sources (TD §3.2). */
export type SourceDefinition<Kind extends SourceKind> = BaseDefinition<Kind> &
  (Kind extends ReadOnlySourceKind ? BatchDefinition<Kind> : unknown);

/** What a kind says about the URLs that belong to it. */
export type SourceUrlRules = Pick<BaseDefinition<SourceKind>, 'kind' | 'ownsUrl' | 'linkCheck'>;

/** One definition per kind: a missing one doesn't compile. */
export type SourceDefinitions = { [Kind in SourceKind]: SourceDefinition<Kind> };
