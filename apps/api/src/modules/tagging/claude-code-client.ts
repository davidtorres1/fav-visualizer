import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { askForTags, type LlmAnswer } from './ask-for-tags.ts';
import type { LlmClient } from './llm-client.ts';
import { STRICT_OUTPUT_JSON_SCHEMA } from './output-schema.ts';
import { buildBookmarksPrompt, buildSystemPrompt } from './prompt.ts';

/** The same as through the API. */
const MODEL = 'claude-haiku-4-5';

/** Two attempts fit in the time that the job has. */
const TIMEOUT_MS = 5 * 60 * 1000;

const MAX_REPORT_BYTES = 10 * 1024 * 1024;

/**
 * All that the command gets to see of the environment. Not the API key, which it
 * would use instead of the subscription, nor the database's password.
 */
const PASSED_ENV_KEYS = [
  'HOME',
  'PATH',
  'USER',
  'LANG',
  'TMPDIR',
  'XDG_CONFIG_HOME',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
];

/** What `claude --output-format json` prints, as far as it's used here. */
const RunReport = Type.Object({
  is_error: Type.Boolean(),
  subtype: Type.String(),
  result: Type.Optional(Type.String()),
  structured_output: Type.Optional(Type.Unknown()),
});

export interface ClaudeCodeClientDeps {
  /** The `claude` command: a name to look up in PATH, or a full path. */
  commandPath: string;
  /** Tests bring their own. */
  processEnv?: NodeJS.ProcessEnv;
}

/** Runs the installed Claude Code, which uses the subscription of whoever is logged in there. */
export function createClaudeCodeClient({ commandPath, processEnv = process.env }: ClaudeCodeClientDeps): LlmClient {
  const commandEnv: NodeJS.ProcessEnv = {
    ...Object.fromEntries(PASSED_ENV_KEYS.flatMap((envKey) => (processEnv[envKey] ? [[envKey, processEnv[envKey]]] : []))),
    MAX_THINKING_TOKENS: '0',
  };

  return {
    async tagChunk({ bookmarks, ...vocabulary }) {
      const commandArguments = [
        '--print',
        // Pages come from anywhere, so there is nothing that their text could make it do.
        ...['--tools', ''],
        ...['--permission-prompts', 'none'],
        // Without the user's own settings, instructions, hooks and MCP servers.
        '--safe-mode',
        '--restricted',
        '--strict-mcp-config',
        '--no-session-persistence',
        ...['--model', MODEL],
        ...['--system-prompt', buildSystemPrompt(vocabulary)],
        ...['--output-format', 'json'],
        ...['--json-schema', JSON.stringify(STRICT_OUTPUT_JSON_SCHEMA)],
      ];

      const bookmarksPrompt = buildBookmarksPrompt(bookmarks);

      return askForTags(bookmarks, async () =>
        readAnswer(await runCommand(commandPath, commandArguments, commandEnv, bookmarksPrompt)),
      );
    },
  };
}

/** Returns what it printed. It also prints a report when it fails. */
function runCommand(
  commandPath: string,
  commandArguments: string[],
  commandEnv: NodeJS.ProcessEnv,
  inputText: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const commandProcess = execFile(
      commandPath,
      commandArguments,
      // Outside of any project.
      { cwd: tmpdir(), env: commandEnv, timeout: TIMEOUT_MS, maxBuffer: MAX_REPORT_BYTES },
      (commandError, printedText, errorText) => {
        if (commandError === null || (printedText.trim() !== '' && !commandError.killed)) {
          resolve(printedText);

          return;
        }

        reject(new Error(describeFailure(commandPath, commandError, errorText)));
      },
    );

    // It may stop before it read everything. The callback says why.
    commandProcess.stdin?.on('error', () => {});

    commandProcess.stdin?.end(inputText);
  });
}

/** Not the error's own message, which repeats the whole prompt. */
function describeFailure(
  commandPath: string,
  { code, killed }: { code?: string | number | null; killed?: boolean },
  errorText: string,
): string {
  if (code === 'ENOENT') {
    return `There is no "${commandPath}" command. Install Claude Code, or set CLAUDE_CODE_PATH to its full path.`;
  }

  if (killed) {
    return 'Claude Code took too long or printed too much.';
  }

  return `Claude Code failed (${code ?? 'no exit code'}). ${errorText.trim().slice(0, 500)}`.trimEnd();
}

function readAnswer(printedText: string): LlmAnswer {
  let runReport: unknown;

  try {
    runReport = JSON.parse(printedText);
  } catch {
    runReport = null;
  }

  if (!Value.Check(RunReport, runReport)) {
    throw new Error('Claude Code printed something other than its report.');
  }

  // It asked the model again by itself, and still got nothing that fits.
  if (runReport.subtype === 'error_max_structured_output_retries') {
    return { problem: 'The answer has the wrong shape.' };
  }

  // Not logged in, or the plan's limit was reached, for example.
  if (runReport.is_error) {
    throw new Error(`Claude Code failed (${runReport.subtype}). ${(runReport.result ?? '').slice(0, 500)}`.trimEnd());
  }

  if (runReport.structured_output === undefined) {
    return { problem: 'The answer has no tags.' };
  }

  return { outputText: JSON.stringify(runReport.structured_output) };
}
