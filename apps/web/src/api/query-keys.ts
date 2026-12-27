/**
 * Every TanStack Query key in one place, so a mutation or a WebSocket message
 * can invalidate exactly the queries it affects.
 */
export const queryKeys = {
  isLoggedIn: ['is-logged-in'] as const,
  devices: ['devices'] as const,
  sources: ['sources'] as const,
  /** Every list of bookmarks. */
  bookmarkLists: ['bookmark-list'] as const,
  bookmarkList: (listQuery: object) => ['bookmark-list', listQuery] as const,
  /** Everything about any bookmark. */
  bookmarks: ['bookmark'] as const,
  /** Everything about one bookmark. */
  bookmark: (bookmarkId: string) => ['bookmark', bookmarkId] as const,
  folders: ['folders'] as const,
  tags: ['tags'] as const,
  graph: ['graph'] as const,
  taggingStatus: ['tagging-status'] as const,
  /** What there is to clean up, for any reason. */
  cleanup: ['cleanup'] as const,
  cleanupQueue: (reason: string | null) => ['cleanup', reason] as const,
};
