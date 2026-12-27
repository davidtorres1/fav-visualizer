import type { BookmarkPage, ClusterQuery, GraphResponse } from '@fav/shared';
import type { DbPool } from '../../db/client.ts';
import type { BookmarksService } from '../bookmarks/service.ts';
import { graphRepo } from './repo.ts';

export interface GraphServiceDeps {
  db: DbPool;
  bookmarksService: Pick<BookmarksService, 'list'>;
}

export type GraphService = ReturnType<typeof createGraphService>;

/** Bookmarks grouped by what they're about (TD §3 "graph"). */
export function createGraphService({ db, bookmarksService }: GraphServiceDeps) {
  return {
    async read(): Promise<GraphResponse> {
      // All from one moment, so that no edge has an end that isn't there.
      return db.begin('isolation level repeatable read read only', async (transaction) => {
        const repo = graphRepo(transaction);

        return {
          clusters: await repo.listClusters(),
          edges: await repo.listEdges(),
          untagged: await repo.countUntagged(),
        };
      });
    },

    /** Empty for a tag that was deleted or merged meanwhile. */
    async listCluster(tagId: string, clusterQuery: ClusterQuery): Promise<BookmarkPage> {
      return bookmarksService.list({ ...clusterQuery, tag: [tagId] });
    },
  };
}
