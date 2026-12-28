import { LlmOutputError, type BookmarkToTag, type TagChunkResponse } from './llm-client.ts';
import { parseOutput } from './output-schema.ts';

/** The first one, and one more. */
const OUTPUT_ATTEMPTS = 2;

/** What the LLM wrote, or why there is nothing to read. */
export type LlmAnswer = { outputText: string } | { problem: string };

/** Asks again after an answer that can't be used. Errors of `askLlm` itself go to the caller. */
export async function askForTags(
  bookmarks: BookmarkToTag[],
  askLlm: () => Promise<LlmAnswer>,
): Promise<TagChunkResponse> {
  let lastProblem = '';

  for (let attemptNumber = 1; attemptNumber <= OUTPUT_ATTEMPTS; attemptNumber++) {
    const llmAnswer = await askLlm();

    const parsedOutput = 'problem' in llmAnswer ? llmAnswer : parseOutput(llmAnswer.outputText, bookmarks.length);

    if ('tags' in parsedOutput) {
      return {
        results: bookmarks.map(({ id }, index) => ({ bookmarkId: id, tags: parsedOutput.tags.get(index + 1)! })),
      };
    }

    lastProblem = parsedOutput.problem;
  }

  throw new LlmOutputError(lastProblem);
}
