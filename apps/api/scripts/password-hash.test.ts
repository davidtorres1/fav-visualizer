import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { verify as verifyPasswordHash } from 'argon2';
import { passwordHashLine } from './password-hash.ts';

test('the printed line survives .env parsing and matches the password', async () => {
  const hashLine = await passwordHashLine('correct horse');

  const parsedHash = parseEnv(hashLine).APP_PASSWORD_HASH;

  assert.ok(parsedHash);
  assert.ok(await verifyPasswordHash(parsedHash, 'correct horse'));
  assert.equal(await verifyPasswordHash(parsedHash, 'wrong'), false);
});

test('refuses a password the login route would not take', async () => {
  await assert.rejects(passwordHashLine(''), /empty/);
  await assert.rejects(passwordHashLine('a'.repeat(1025)), /too long/);
});

test('reads a piped password with or without a final newline', async () => {
  const scriptPath = fileURLToPath(new URL('./password-hash.ts', import.meta.url));

  for (const pipedInput of ['correct horse', 'correct horse\n']) {
    const scriptRun = spawnSync(process.execPath, [scriptPath], { input: pipedInput, encoding: 'utf8' });

    assert.equal(scriptRun.status, 0, scriptRun.stderr);

    const parsedHash = parseEnv(scriptRun.stdout).APP_PASSWORD_HASH;

    assert.ok(await verifyPasswordHash(parsedHash!, 'correct horse'));
  }

  assert.equal(spawnSync(process.execPath, [scriptPath], { input: '' }).status, 1);
});
