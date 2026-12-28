import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createClaudeCodeClient } from './claude-code-client.ts';
import { createLlmClient } from './create-llm-client.ts';
import { LlmOutputError, type TagChunkRequest } from './llm-client.ts';

const CHUNK: TagChunkRequest = {
  bookmarks: ['first', 'second'].map((id) => ({
    id,
    title: `Title of ${id}`,
    url: `https://${id}.example/`,
    folderPath: [],
    description: null,
    excerpt: null,
    rejectedTags: [],
  })),
  tags: ['css'],
  aliases: [],
  blockedNames: [],
};

const GOOD_REPORT = {
  is_error: false,
  subtype: 'success',
  structured_output: {
    results: [
      { bookmark: 2, tags: ['database'] },
      { bookmark: 1, tags: ['css'] },
    ],
  },
};

interface CommandCall {
  commandArguments: string[];
  inputText: string;
  envKeys: string[];
}

/** A command that prints `printedText`, and notes how it was called. */
async function createFakeCommand(testContext: TestContext, printedText: string, exitCode = 0) {
  const commandFolder = await mkdtemp(join(tmpdir(), 'fav-claude-'));

  testContext.after(() => rm(commandFolder, { recursive: true }));

  const commandPath = join(commandFolder, 'claude');

  const callsPath = join(commandFolder, 'calls.jsonl');

  await writeFile(
    commandPath,
    `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const inputText = readFileSync(0, 'utf8');
const commandCall = { commandArguments: process.argv.slice(2), inputText, envKeys: Object.keys(process.env) };
appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(commandCall) + '\\n');
process.stdout.write(${JSON.stringify(printedText)});
process.exitCode = ${exitCode};
`,
  );

  await chmod(commandPath, 0o755);

  const readCalls = async () =>
    (await readFile(callsPath, 'utf8'))
      .trim()
      .split('\n')
      .map((callLine) => JSON.parse(callLine) as CommandCall);

  return { commandPath, readCalls };
}

test('asks for tags without tools, and gives them back by bookmark', async (testContext) => {
  const { commandPath, readCalls } = await createFakeCommand(testContext, JSON.stringify(GOOD_REPORT));

  assert.deepEqual(await createClaudeCodeClient({ commandPath }).tagChunk(CHUNK), {
    results: [
      { bookmarkId: 'first', tags: ['css'] },
      { bookmarkId: 'second', tags: ['database'] },
    ],
  });

  const commandCalls = await readCalls();

  assert.equal(commandCalls.length, 1);

  const { commandArguments, inputText } = commandCalls[0]!;

  assert.equal(commandArguments[commandArguments.indexOf('--tools') + 1], '');
  assert.ok(commandArguments.includes('--safe-mode'));
  assert.match(inputText, /Title of second/);
});

test('hides the API key and other secrets from the command', async (testContext) => {
  const { commandPath, readCalls } = await createFakeCommand(testContext, JSON.stringify(GOOD_REPORT));

  const processEnv = { HOME: '/home/me', ANTHROPIC_API_KEY: 'key', ANTHROPIC_AUTH_TOKEN: 'token', DATABASE_URL: 'url' };

  await createClaudeCodeClient({ commandPath, processEnv }).tagChunk(CHUNK);

  const [{ envKeys }] = (await readCalls()) as [CommandCall];

  assert.ok(envKeys.includes('HOME'));

  for (const secretKey of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'DATABASE_URL']) {
    assert.ok(!envKeys.includes(secretKey), secretKey);
  }
});

test('asks once more after an answer that cannot be used, then gives up', async (testContext) => {
  const badReports = [
    { ...GOOD_REPORT, structured_output: { results: [] } },
    { is_error: false, subtype: 'success', result: 'No.' },
    { is_error: true, subtype: 'error_max_structured_output_retries' },
  ];

  for (const badReport of badReports) {
    const { commandPath, readCalls } = await createFakeCommand(testContext, JSON.stringify(badReport));

    await assert.rejects(createClaudeCodeClient({ commandPath }).tagChunk(CHUNK), LlmOutputError);

    assert.equal((await readCalls()).length, 2);
  }
});

test('a failure of the command is another kind of error, that says what to do', async (testContext) => {
  const loggedOut = await createFakeCommand(
    testContext,
    JSON.stringify({ is_error: true, subtype: 'success', result: 'Please run /login' }),
    1,
  );

  const silentFailure = await createFakeCommand(testContext, '', 3);

  const otherOutput = await createFakeCommand(testContext, 'Hello');

  const expectedMessages: [commandPath: string, expectedMessage: RegExp][] = [
    [loggedOut.commandPath, /Please run \/login/],
    [silentFailure.commandPath, /failed \(3\)/],
    [otherOutput.commandPath, /other than its report/],
    [join(tmpdir(), 'no-such-claude'), /CLAUDE_CODE_PATH/],
  ];

  for (const [commandPath, expectedMessage] of expectedMessages) {
    await assert.rejects(createClaudeCodeClient({ commandPath }).tagChunk(CHUNK), (caughtError: Error) => {
      assert.ok(!(caughtError instanceof LlmOutputError));
      assert.match(caughtError.message, expectedMessage);

      return true;
    });
  }
});

test('the API needs a key, and the subscription does not', () => {
  assert.equal(createLlmClient({ TAGGING_PROVIDER: 'api', CLAUDE_CODE_PATH: 'claude' }), null);
  assert.ok(createLlmClient({ TAGGING_PROVIDER: 'api', CLAUDE_CODE_PATH: 'claude', ANTHROPIC_API_KEY: 'key' }));
  assert.ok(createLlmClient({ TAGGING_PROVIDER: 'claude-code', CLAUDE_CODE_PATH: 'claude' }));
});
