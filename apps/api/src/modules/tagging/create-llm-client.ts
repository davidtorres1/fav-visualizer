import type { Config } from '../../config.ts';
import { createAnthropicClient } from './anthropic-client.ts';
import { createClaudeCodeClient } from './claude-code-client.ts';
import type { LlmClient } from './llm-client.ts';

export type LlmClientConfig = Pick<Config, 'TAGGING_PROVIDER' | 'ANTHROPIC_API_KEY' | 'CLAUDE_CODE_PATH'>;

/** The one that the config asks for, or null when it has no key for it. */
export function createLlmClient({
  TAGGING_PROVIDER: taggingProvider,
  ANTHROPIC_API_KEY: apiKey,
  CLAUDE_CODE_PATH: commandPath,
}: LlmClientConfig): LlmClient | null {
  if (taggingProvider === 'claude-code') {
    return createClaudeCodeClient({ commandPath });
  }

  return apiKey === undefined ? null : createAnthropicClient({ apiKey });
}
