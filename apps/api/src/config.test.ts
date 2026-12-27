import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ConfigError, loadConfig, loadMigrationConfig } from './config.ts';

const DATABASE_URL = 'postgres://fav_app:fav_app@localhost:5433/fav';

function configErrorMatching(...expectedPatterns: RegExp[]) {
  return (thrownError: unknown) => {
    assert.ok(thrownError instanceof ConfigError);

    for (const expectedPattern of expectedPatterns) {
      assert.match(thrownError.message, expectedPattern);
    }

    return true;
  };
}

describe('loadConfig', () => {
  test('applies defaults and converts types', () => {
    assert.deepEqual(
      { ...loadConfig({ DATABASE_URL }) },
      { NODE_ENV: 'development', HOST: '127.0.0.1', PORT: 3000, LOG_LEVEL: 'info', DATABASE_URL },
    );

    const loadedConfig = loadConfig({ DATABASE_URL, PORT: '8080', LOG_LEVEL: 'debug', NODE_ENV: 'test' });

    assert.equal(loadedConfig.PORT, 8080);
    assert.equal(loadedConfig.LOG_LEVEL, 'debug');
    assert.equal(loadedConfig.NODE_ENV, 'test');
  });

  test('ignores unrelated env vars and treats empty values as unset', () => {
    const loadedConfig = loadConfig({ DATABASE_URL, PORT: '', HOME: '/home/me' });

    assert.equal(loadedConfig.PORT, 3000);
    assert.equal('HOME' in loadedConfig, false);
  });

  test('is frozen', () => {
    assert.ok(Object.isFrozen(loadConfig({ DATABASE_URL })));
  });

  test('rejects a missing DATABASE_URL', () => {
    assert.throws(() => loadConfig({}), configErrorMatching(/DATABASE_URL: is required/));
  });

  test('rejects an invalid port', () => {
    for (const invalidPort of ['abc', '0', '70000', '80.5']) {
      assert.throws(() => loadConfig({ DATABASE_URL, PORT: invalidPort }), configErrorMatching(/PORT: /), invalidPort);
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

  test('loadMigrationConfig needs only the migration URL', () => {
    const MIGRATION_DATABASE_URL = 'postgres://fav_owner:fav_owner@localhost:5433/fav';

    assert.deepEqual({ ...loadMigrationConfig({ MIGRATION_DATABASE_URL }) }, { LOG_LEVEL: 'info', MIGRATION_DATABASE_URL });

    assert.throws(
      () => loadMigrationConfig({ DATABASE_URL }),
      configErrorMatching(/MIGRATION_DATABASE_URL: is required/),
    );
  });

  test('does not echo values, which may hold secrets', () => {
    assert.throws(
      () => loadConfig({ DATABASE_URL: 'mysql://user:s3cret@db/fav' }),
      (thrownError: Error) => !thrownError.message.includes('s3cret'),
    );
  });
});
