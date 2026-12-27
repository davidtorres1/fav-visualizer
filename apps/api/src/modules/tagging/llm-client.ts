/** What the LLM gets to know about a bookmark. */
export interface BookmarkToTag {
  id: string;
  title: string;
  url: string;
  /** Where a browser has it. */
  folderPath: string[];
  description: string | null;
  /** The beginning of the page's text. */
  excerpt: string | null;
  /** Names of tags that the user took off it. */
  rejectedTags: string[];
}

export interface TagChunkRequest {
  bookmarks: BookmarkToTag[];
  /** Every tag there is, most used first. */
  tags: string[];
  /** Other names, and the tags they stand for. */
  aliases: { alias: string; tag: string }[];
  /** Names that must not be used. */
  blockedNames: string[];
}

export interface TagChunkResponse {
  /** One for each bookmark. */
  results: { bookmarkId: string; tags: string[] }[];
}

/** Chooses tags for bookmarks. Any error but `LlmOutputError` may pass. */
export interface LlmClient {
  tagChunk: (tagChunkRequest: TagChunkRequest) => Promise<TagChunkResponse>;
}

/** The LLM answered, twice, with something that can't be used. */
export class LlmOutputError extends Error {
  override name = 'LlmOutputError';
}
