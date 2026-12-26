import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppError } from './app-error.ts';

test('AppError carries code, status, message and details', () => {
  const appError = new AppError('BOOKMARK_EXISTS', 409, 'A bookmark with this URL already exists.', {
    existingId: 'b1',
  });

  assert.ok(appError instanceof Error);
  assert.equal(appError.name, 'AppError');
  assert.equal(appError.code, 'BOOKMARK_EXISTS');
  assert.equal(appError.status, 409);
  assert.equal(appError.message, 'A bookmark with this URL already exists.');
  assert.deepEqual(appError.details, { existingId: 'b1' });
  assert.ok(appError.stack);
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
