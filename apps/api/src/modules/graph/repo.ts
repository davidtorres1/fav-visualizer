import type { GraphCluster, GraphEdge } from '@fav/shared';
import type { Db } from '../../db/client.ts';

export function graphRepo(db: Db) {
  return {
    /** The largest first. Tags without a bookmark have none. */
    async listClusters(): Promise<GraphCluster[]> {
      return db<GraphCluster[]>`
        select t.id as tag_id, t.name, count(*)::int as size
        from tags t
        join bookmark_tags bt on bt.tag_id = t.id
        join bookmarks b on b.id = bt.bookmark_id
        where t.blocked_at is null and b.status = 'active'
        group by t.id
        order by size desc, t.name`;
    },

    async listEdges(): Promise<GraphEdge[]> {
      return db<GraphEdge[]>`
        select one.tag_id as a, other.tag_id as b, count(*)::int as weight
        from bookmark_tags one
        join bookmark_tags other on other.bookmark_id = one.bookmark_id and other.tag_id > one.tag_id
        join bookmarks b on b.id = one.bookmark_id
        join tags one_tag on one_tag.id = one.tag_id
        join tags other_tag on other_tag.id = other.tag_id
        where b.status = 'active' and one_tag.blocked_at is null and other_tag.blocked_at is null
        group by one.tag_id, other.tag_id
        order by weight desc, a, b`;
    },

    async countUntagged(): Promise<number> {
      const [untaggedRow] = await db<[{ untaggedCount: number }]>`
        select count(*)::int as untagged_count
        from bookmarks b
        where b.status = 'active' and not exists (select 1 from bookmark_tags bt where bt.bookmark_id = b.id)`;

      return untaggedRow.untaggedCount;
    },
  };
}
