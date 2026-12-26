import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLogger } from './logger.ts';

function captureLogLines() {
  const loggedLines: Record<string, unknown>[] = [];

  const memoryDestination = {
    write: (jsonLine: string) => {
      loggedLines.push(JSON.parse(jsonLine) as Record<string, unknown>);
    },
  };

  return { loggedLines, testLogger: createLogger({ LOG_LEVEL: 'info' }, memoryDestination) };
}

test('redacts credentials in a logged request', () => {
  const { loggedLines, testLogger } = captureLogLines();

  testLogger.info(
    {
      req: {
        method: 'POST',
        url: '/v1/auth/login',
        headers: { authorization: 'Bearer dev-token', cookie: 'sid=abc', host: 'localhost' },
        body: { email: 'me@example.com', password: 'hunter2' },
      },
      res: { statusCode: 200, headers: { 'set-cookie': 'sid=new' } },
      token: 'top-level-token',
      err: { config: { headers: { authorization: 'Bearer deep' } } },
    },
    'request completed',
  );

  const serializedLines = JSON.stringify(loggedLines);

  for (const secretValue of ['dev-token', 'sid=abc', 'hunter2', 'sid=new', 'top-level-token', 'deep']) {
    assert.ok(!serializedLines.includes(secretValue), `${secretValue} leaked`);
  }

  assert.deepEqual(loggedLines[0]?.req, {
    method: 'POST',
    url: '/v1/auth/login',
    headers: { authorization: '[Redacted]', cookie: '[Redacted]', host: 'localhost' },
    body: { email: 'me@example.com', password: '[Redacted]' },
  });
  assert.equal(loggedLines[0]?.token, '[Redacted]');
});

test('respects the configured level', () => {
  const { loggedLines, testLogger } = captureLogLines();

  testLogger.debug('hidden');
  testLogger.info('shown');

  assert.deepEqual(
    loggedLines.map((loggedLine) => loggedLine.msg),
    ['shown'],
  );
});
