import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLogger } from './logger.ts';

function capture() {
  const lines: Record<string, unknown>[] = [];

  const destination = {
    write: (chunk: string) => {
      lines.push(JSON.parse(chunk) as Record<string, unknown>);
    },
  };

  return { lines, logger: createLogger({ LOG_LEVEL: 'info' }, destination) };
}

test('redacts credentials in a logged request', () => {
  const { lines, logger } = capture();

  logger.info(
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

  const output = JSON.stringify(lines);

  for (const secret of ['dev-token', 'sid=abc', 'hunter2', 'sid=new', 'top-level-token', 'deep']) {
    assert.ok(!output.includes(secret), `${secret} leaked`);
  }

  assert.deepEqual(lines[0]?.req, {
    method: 'POST',
    url: '/v1/auth/login',
    headers: { authorization: '[Redacted]', cookie: '[Redacted]', host: 'localhost' },
    body: { email: 'me@example.com', password: '[Redacted]' },
  });
  assert.equal(lines[0]?.token, '[Redacted]');
});

test('respects the configured level', () => {
  const { lines, logger } = capture();

  logger.debug('hidden');
  logger.info('shown');

  assert.deepEqual(
    lines.map((line) => line.msg),
    ['shown'],
  );
});
