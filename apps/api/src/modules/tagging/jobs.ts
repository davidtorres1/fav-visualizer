import type { LlmClient } from './llm-client.ts';
import type { TaggingService } from './service.ts';

/** `tagging.drain`. Without an LLM, bookmarks wait until there is one. */
export const drainTaggingJob =
  (taggingService: Pick<TaggingService, 'tagNextChunk'>, llmClient: LlmClient | null) => async () => {
    if (llmClient) {
      await taggingService.tagNextChunk(llmClient);
    }
  };
