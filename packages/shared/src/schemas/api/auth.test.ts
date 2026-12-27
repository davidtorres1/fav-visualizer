import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { LoginRequest } from './auth.ts';

test('LoginRequest takes one non-empty password', () => {
  assert.ok(Value.Check(LoginRequest, { password: 'correct horse' }));

  for (const invalidLogin of [{}, { password: '' }, { password: 'a'.repeat(1025) }, { password: 'a', email: 'b' }]) {
    assert.equal(Value.Check(LoginRequest, invalidLogin), false);
  }
});
