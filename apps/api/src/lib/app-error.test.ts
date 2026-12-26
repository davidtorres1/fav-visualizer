import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppError } from './app-error.ts';

test('AppError carries code, status, message and details', () => {
  const error = new AppError('BOOKMARK_EXISTS', 409, 'A bookmark with this URL already exists.', {
    existingId: 'b1',
  });

  assert.ok(error instanceof Error);
  assert.equal(error.name, 'AppError');
  assert.equal(error.code, 'BOOKMARK_EXISTS');
  assert.equal(error.status, 409);
  assert.equal(error.message, 'A bookmark with this URL already exists.');
  assert.deepEqual(error.details, { existingId: 'b1' });
  assert.ok(error.stack);
});

test('details are optional', () => {
  assert.equal(new AppError('NOT_FOUND', 404, 'Not found.').details, undefined);
});

test('the compiler ties status to code', () => {
  // @ts-expect-error NOT_FOUND is 404, not 400
  void new AppError('NOT_FOUND', 400, 'Not found.');

  // @ts-expect-error not an ErrorCode
  void new AppError('TEAPOT', 418, 'Short and stout.');
});
