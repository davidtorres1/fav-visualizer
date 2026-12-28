import Anthropic from '@anthropic-ai/sdk';
import type { Config } from '../../config.ts';
import { askForTags } from './ask-for-tags.ts';
import type { LlmClient } from './llm-client.ts';
import { OUTPUT_JSON_SCHEMA } from './output-schema.ts';
import { buildBookmarksPrompt, buildSystemPrompt } from './prompt.ts';

/** The choice of the spec: cheap, and good enough for topics. */
const MODEL = 'claude-haiku-4-5';

const TIMEOUT_MS = 90_000;

/** Each bookmark takes about 30. */
const MAX_OUTPUT_TOKENS = 8_192;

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
      return askForTags(bookmarks, async () => {
        const llmMessage = await anthropic.messages.create({
          model: MODEL,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: buildSystemPrompt(vocabulary),
          messages: [{ role: 'user', content: buildBookmarksPrompt(bookmarks) }],
          output_config: { format: { type: 'json_schema', schema: OUTPUT_JSON_SCHEMA } },
        });

        // A refusal or an answer that was cut off isn't what the schema promises.
        if (llmMessage.stop_reason !== 'end_turn') {
          return { problem: `The answer ended early (${llmMessage.stop_reason}).` };
        }

        return { outputText: llmMessage.content.map((block) => (block.type === 'text' ? block.text : '')).join('') };
      });
    },
  };
}
