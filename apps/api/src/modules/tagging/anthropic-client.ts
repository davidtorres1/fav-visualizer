import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '../../config.ts';
import { LlmOutputError, type LlmClient } from './llm-client.ts';
import { OUTPUT_JSON_SCHEMA, parseOutput } from './output-schema.ts';
import { buildBookmarksPrompt, buildSystemPrompt } from './prompt.ts';

/** The choice of the spec: cheap, and good enough for topics. */
const MODEL = 'claude-haiku-4-5';

const TIMEOUT_MS = 90_000;

/** Each bookmark takes about 30. */
const MAX_OUTPUT_TOKENS = 8_192;

/** The first one, and one more. */
const OUTPUT_ATTEMPTS = 2;

export type FetchFunction = NonNullable<ConstructorParameters<typeof Anthropic>[0]>['fetch'];

export interface AnthropicClientDeps {
  apiKey: NonNullable<Config['ANTHROPIC_API_KEY']>;
  /** Tests bring their own. */
  fetch?: FetchFunction;
}

export function createAnthropicClient({ apiKey, fetch: fetchFunction }: AnthropicClientDeps): LlmClient {
  const anthropic = new Anthropic({
    apiKey,
    maxRetries: 2,
    timeout: TIMEOUT_MS,
    ...(fetchFunction && { fetch: fetchFunction }),
  });

  return {
    async tagChunk({ bookmarks, ...vocabulary }) {
      let lastProblem = '';

      for (let attemptNumber = 1; attemptNumber <= OUTPUT_ATTEMPTS; attemptNumber++) {
        const llmMessage = await anthropic.messages.create({
          model: MODEL,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: buildSystemPrompt(vocabulary),
          messages: [{ role: 'user', content: buildBookmarksPrompt(bookmarks) }],
          output_config: { format: { type: 'json_schema', schema: OUTPUT_JSON_SCHEMA } },
        });

        // A refusal or an answer that was cut off isn't what the schema promises.
        if (llmMessage.stop_reason !== 'end_turn') {
          lastProblem = `The answer ended early (${llmMessage.stop_reason}).`;

          continue;
        }

        const outputText = llmMessage.content.map((block) => (block.type === 'text' ? block.text : '')).join('');

        const parsedOutput = parseOutput(outputText, bookmarks.length);

        if ('tags' in parsedOutput) {
          return {
            results: bookmarks.map(({ id }, index) => ({ bookmarkId: id, tags: parsedOutput.tags.get(index + 1)! })),
          };
        }

        lastProblem = parsedOutput.problem;
      }

      throw new LlmOutputError(lastProblem);
    },
  };
}
