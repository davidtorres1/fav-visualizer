import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnthropicClient } from './anthropic-client.ts';
import { LlmOutputError, type BookmarkToTag, type TagChunkRequest } from './llm-client.ts';
import { parseOutput } from './output-schema.ts';
import { buildBookmarksPrompt, buildSystemPrompt } from './prompt.ts';

const makeBookmark = (id: string, overrides: Partial<BookmarkToTag> = {}): BookmarkToTag => ({
  id,
  title: `Title of ${id}`,
  url: `https://${id}.example/`,
  folderPath: [],
  description: null,
  excerpt: null,
  rejectedTags: [],
  ...overrides,
});

const CHUNK: TagChunkRequest = {
  bookmarks: [makeBookmark('first'), makeBookmark('second')],
  tags: ['css', 'database'],
  aliases: [{ alias: 'db', tag: 'database' }],
  blockedNames: ['spam'],
};

const GOOD_ANSWER = '{"results":[{"bookmark":2,"tags":["database"]},{"bookmark":1,"tags":["css","color"]}]}';

/** Answers as the API does, one after the other. A number is an error status. */
function createClient(...answers: (string | number | { stopReason: string })[]) {
  const sentBodies: Record<string, unknown>[] = [];

  const llmClient = createAnthropicClient({
    apiKey: 'test-key',
    fetch: async (_url, requestInit) => {
      sentBodies.push(JSON.parse(requestInit?.body as string) as Record<string, unknown>);

      const answer = answers[Math.min(sentBodies.length, answers.length) - 1]!;

      if (typeof answer === 'number') {
        return Response.json(
          { type: 'error', error: { type: 'api_error', message: 'Broken' } },
          { status: answer, headers: { 'retry-after-ms': '1' } },
        );
      }

      return Response.json({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-4-5',
        content: [{ type: 'text', text: typeof answer === 'string' ? answer : '' }],
        stop_reason: typeof answer === 'string' ? 'end_turn' : answer.stopReason,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    },
  });

  return { llmClient, sentBodies };
}

test('asks for tags, and gives them back by bookmark', async () => {
  const { llmClient, sentBodies } = createClient(GOOD_ANSWER);

  assert.deepEqual(await llmClient.tagChunk(CHUNK), {
    results: [
      { bookmarkId: 'first', tags: ['css', 'color'] },
      { bookmarkId: 'second', tags: ['database'] },
    ],
  });
  assert.equal(sentBodies.length, 1);
  assert.equal(sentBodies[0]!.model, 'claude-haiku-4-5');
});

test('asks once more after an answer that cannot be used, then gives up', async () => {
  const secondTry = createClient('{"results":[]}', GOOD_ANSWER);

  assert.equal((await secondTry.llmClient.tagChunk(CHUNK)).results.length, 2);

  for (const badAnswer of ['{"results":[]}', 'not json', { stopReason: 'refusal' }, { stopReason: 'max_tokens' }]) {
    const { llmClient, sentBodies } = createClient(badAnswer);

    await assert.rejects(llmClient.tagChunk(CHUNK), LlmOutputError);
    assert.equal(sentBodies.length, 2);
  }
});

test('a problem of the service is another kind of error', async () => {
  const { llmClient, sentBodies } = createClient(529);

  await assert.rejects(llmClient.tagChunk(CHUNK), (caughtError) => !(caughtError instanceof LlmOutputError));

  assert.equal(sentBodies.length, 3);
});

test('refuses answers that leave out a bookmark, or have too many or no tags', () => {
  const badAnswers = [
    '{"results":[{"bookmark":1,"tags":["a"]}]}',
    '{"results":[{"bookmark":1,"tags":["a"]},{"bookmark":3,"tags":["a"]}]}',
    '{"results":[{"bookmark":1,"tags":["a"]},{"bookmark":2,"tags":["a","b","c","d","e"]}]}',
    '{"results":[{"bookmark":1,"tags":["a"]},{"bookmark":2,"tags":[]}]}',
    '{"results":[{"bookmark":1,"tags":["a"]},{"bookmark":2,"tags":["a"]},{"bookmark":2,"tags":["b"]}]}',
    '[]',
    'null',
  ];

  for (const badAnswer of badAnswers) {
    assert.ok('problem' in parseOutput(badAnswer, 2), badAnswer);
  }

  assert.ok('tags' in parseOutput(GOOD_ANSWER, 2));
});

test('the prompt has the whole vocabulary', () => {
  const systemPrompt = buildSystemPrompt(CHUNK);

  for (const expectedLine of ['css', 'database', 'db → database', 'spam']) {
    assert.ok(systemPrompt.split('\n').includes(expectedLine), expectedLine);
  }

  assert.match(buildSystemPrompt({ tags: [], aliases: [], blockedNames: [] }), /Empty so far/);
});

test('the prompt says what is known about each bookmark, with only the beginning of the text', () => {
  const bookmarksPrompt = buildBookmarksPrompt([
    makeBookmark('first', { excerpt: 'x'.repeat(20_000), folderPath: ['Bar', 'Dev'], rejectedTags: ['news'] }),
    makeBookmark('second', { title: 'A "quoted"\ntitle' }),
  ]);

  const [, firstLine, secondLine, ...otherLines] = bookmarksPrompt.split('\n');

  const { text, ...firstEntry } = JSON.parse(firstLine!) as { text: string };

  assert.equal(text.length, 8_000);
  assert.deepEqual(firstEntry, {
    bookmark: 1,
    title: 'Title of first',
    url: 'https://first.example/',
    folder: 'Bar / Dev',
    tagsNotToUse: ['news'],
  });
  assert.deepEqual(JSON.parse(secondLine!), {
    bookmark: 2,
    title: 'A "quoted"\ntitle',
    url: 'https://second.example/',
  });
  assert.deepEqual(otherLines, []);
});
