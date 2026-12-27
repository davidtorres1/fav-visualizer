import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashSecret, newSecret } from './secrets.ts';

test('newSecret returns 32 random bytes, safe in a cookie or URL', () => {
  const generatedSecret = newSecret();

  assert.match(generatedSecret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(generatedSecret, 'base64url').length, 32);
  assert.notEqual(newSecret(), generatedSecret);
});

test('hashSecret is the sha256 of the text', () => {
  assert.equal(
    hashSecret('abc').toString('hex'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
