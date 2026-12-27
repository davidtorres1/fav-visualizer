import { LoginRequest } from '@fav/shared';
import { expect, test } from 'vitest';
import { findFormErrors } from './form-errors.ts';

test('returns null for valid values', () => {
  expect(findFormErrors(LoginRequest, { password: 'a' })).toBeNull();
});

test('uses the custom message only for an empty field', () => {
  const emptyMessages = { password: 'Enter the password.' };

  expect(findFormErrors(LoginRequest, { password: '' }, emptyMessages)).toEqual({ password: 'Enter the password.' });

  const tooLongErrors = findFormErrors(LoginRequest, { password: 'a'.repeat(1025) }, emptyMessages);

  expect(tooLongErrors?.password).toMatch(/1024/);
});
