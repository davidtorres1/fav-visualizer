import type { BookmarkDetail, Placement } from '@fav/shared';
import { BrowserPlacement } from './BrowserPlacement.tsx';
import { XPlacement } from './XPlacement.tsx';

export type PlacementOf<Kind extends Placement['kind']> = Extract<Placement, { kind: Kind }>;

interface PlacementItemProps {
  placement: Placement;
  bookmark: BookmarkDetail;
}

/** One copy of the bookmark, shown as its kind of source needs. */
export function PlacementItem({ placement, bookmark }: PlacementItemProps) {
  switch (placement.kind) {
    case 'browser':
      return <BrowserPlacement placement={placement} bookmark={bookmark} />;
    case 'x':
      return <XPlacement placement={placement} />;
  }
}

/** A bookmark can have several copies in one source. */
export function placementKey(placement: Placement): string {
  return `${placement.sourceId} ${placement.kind === 'browser' ? placement.nodeId : placement.postId}`;
}
