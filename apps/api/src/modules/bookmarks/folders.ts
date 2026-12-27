import type { FolderNode, FolderTrees } from '@fav/shared';
import type { Db } from '../../db/client.ts';

interface FolderRow {
  sourceId: string;
  sourceName: string;
  /** Null for a browser without bookmarks. */
  folderPath: string[] | null;
  bookmarkCount: number;
}

/** The folders of every connected browser, from where its bookmarks are (TD §3 "bookmarks"). */
export async function readFolderTrees(db: Db): Promise<FolderTrees> {
  // Each bookmark counts once in every folder above it.
  const folderRows = await db<FolderRow[]>`
    select s.id as source_id, s.name as source_name, folder.folder_path, count(distinct folder.bookmark_id) as bookmark_count
    from sources s
    join devices d on d.id = s.device_id and d.revoked_at is null
    left join lateral (
      select p.bookmark_id, p.folder_path[1:depth] as folder_path
      from placements p
      join bookmarks b on b.id = p.bookmark_id and b.status = 'active'
      cross join generate_series(1, cardinality(p.folder_path)) as depth
      where p.source_id = s.id
    ) as folder on true
    where s.kind = 'browser'
    group by s.id, s.name, folder.folder_path
    order by s.name, s.id, folder.folder_path nulls first`;

  const treesBySource = new Map<string, FolderTrees['sources'][number]>();

  /** Every folder by its path. A parent's path sorts before those of its children. */
  const foldersByPath = new Map<string, FolderNode>();

  for (const { sourceId, sourceName, folderPath, bookmarkCount } of folderRows) {
    const sourceTree = treesBySource.get(sourceId) ?? { sourceId, name: sourceName, tree: [] };

    treesBySource.set(sourceId, sourceTree);

    if (folderPath === null) {
      continue;
    }

    const folderNode: FolderNode = { name: folderPath.at(-1)!, count: bookmarkCount, children: [] };

    foldersByPath.set(toPathKey(sourceId, folderPath), folderNode);

    const parentFolder = foldersByPath.get(toPathKey(sourceId, folderPath.slice(0, -1)));

    (parentFolder?.children ?? sourceTree.tree).push(folderNode);
  }

  return { sources: [...treesBySource.values()] };
}

const toPathKey = (sourceId: string, folderPath: string[]) => JSON.stringify([sourceId, ...folderPath]);
