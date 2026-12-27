import type { BookmarkDetail } from '@fav/shared';
import type { PlacementOf } from './PlacementItem.tsx';

interface BrowserPlacementProps {
  placement: PlacementOf<'browser'>;
  bookmark: BookmarkDetail;
}

/** A copy in a browser. Its title and address only show when they differ from the bookmark's. */
export function BrowserPlacement({ placement, bookmark }: BrowserPlacementProps) {
  const { sourceName, folderPath, title, url } = placement;

  return (
    <li>
      <p className="panel-source">{sourceName}</p>
      <p>{folderPath.map((folderName) => folderName.trim() || 'Unnamed folder').join(' › ') || 'Not in a folder'}</p>
      {title !== bookmark.title && <p>Titled “{title}”</p>}
      {url !== bookmark.url && <p>{url}</p>}
    </li>
  );
}
