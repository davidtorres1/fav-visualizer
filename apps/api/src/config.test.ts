import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ConfigError, loadConfig } from './config.ts';

const DATABASE_URL = 'postgres://fav_app:fav_app@localhost:5433/fav';

function configErrorMatching(...patterns: RegExp[]) {
  return (error: unknown) => {
    assert.ok(error instanceof ConfigError);

    for (const pattern of patterns) assert.match(error.message, pattern);

    return true;
  };
}

describe('loadConfig', () => {
  test('applies defaults and converts types', () => {
    assert.deepEqual(
      { ...loadConfig({ DATABASE_URL }) },
      { NODE_ENV: 'development', HOST: '127.0.0.1', PORT: 3000, LOG_LEVEL: 'info', DATABASE_URL },
    );

    const config = loadConfig({ DATABASE_URL, PORT: '8080', LOG_LEVEL: 'debug', NODE_ENV: 'test' });

    assert.equal(config.PORT, 8080);
    assert.equal(config.LOG_LEVEL, 'debug');
    assert.equal(config.NODE_ENV, 'test');
  });

  test('ignores unrelated env vars and treats empty values as unset', () => {
    const config = loadConfig({ DATABASE_URL, PORT: '', HOME: '/home/me' });

    assert.equal(config.PORT, 3000);
    assert.equal('HOME' in config, false);
  });

  test('is frozen', () => {
    assert.ok(Object.isFrozen(loadConfig({ DATABASE_URL })));
  });

  test('rejects a missing DATABASE_URL', () => {
    assert.throws(() => loadConfig({}), configErrorMatching(/DATABASE_URL: is required/));
  });

  test('rejects an invalid port', () => {
    for (const PORT of ['abc', '0', '70000', '80.5']) {
      assert.throws(() => loadConfig({ DATABASE_URL, PORT }), configErrorMatching(/PORT: /), PORT);
    }
  });

  test('lists every bad key at once', () => {
    assert.throws(
      () => loadConfig({ DATABASE_URL: 'mysql://x', PORT: 'abc', LOG_LEVEL: 'loud' }),
      configErrorMatching(
        /DATABASE_URL: must match pattern/,
        /PORT: must be integer/,
        /LOG_LEVEL: must be one of fatal, error, warn, info, debug, trace, silent/,
      ),
    );
  });

  test('does not echo values, which may hold secrets', () => {
    assert.throws(
      () => loadConfig({ DATABASE_URL: 'mysql://user:s3cret@db/fav' }),
      (error: Error) => !error.message.includes('s3cret'),
    );
  });
});
