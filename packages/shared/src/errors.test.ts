import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Value } from 'typebox/value';
import { ERROR_CODES, ERROR_STATUS, ErrorCodeSchema, ErrorEnvelope } from './errors.ts';

describe('error catalog', () => {
  test('every ErrorCode has an HTTP error status', () => {
    assert.ok(ERROR_CODES.length > 0);

    for (const errorCode of ERROR_CODES) {
      const httpStatus = ERROR_STATUS[errorCode];

      assert.ok(Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus < 600, `${errorCode} → ${httpStatus}`);
    }
  });

  test('statuses match TD §7', () => {
    assert.deepEqual(
      { ...ERROR_STATUS },
      {
        VALIDATION_FAILED: 400,
        PAIRING_CODE_INVALID: 400,
        UNAUTHENTICATED: 401,
        INVALID_CREDENTIALS: 401,
        DEVICE_REVOKED: 401,
        SNAPSHOT_INCOMPLETE: 409,
        NOT_FOUND: 404,
        BOOKMARK_EXISTS: 409,
        TAG_EXISTS: 409,
        INVALID_URL: 422,
        TAG_LIMIT_EXCEEDED: 422,
        TAG_BLOCKED: 422,
        INVALID_MERGE: 422,
        RATE_LIMITED: 429,
        INTERNAL: 500,
        UNAVAILABLE: 503,
      },
    );
  });

  test('ErrorCodeSchema accepts every code and nothing else', () => {
    for (const errorCode of ERROR_CODES) {
      assert.ok(Value.Check(ErrorCodeSchema, errorCode), errorCode);
    }

    assert.equal(Value.Check(ErrorCodeSchema, 'TEAPOT'), false);
  });
});

describe('ErrorEnvelope', () => {
  test('accepts a valid envelope', () => {
    assert.ok(
      Value.Check(ErrorEnvelope, {
        error: {
          code: 'BOOKMARK_EXISTS',
          message: 'A bookmark with this URL already exists.',
          details: { existingId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc' },
          requestId: 'req-1a2b',
        },
      }),
    );

    assert.ok(
      Value.Check(ErrorEnvelope, {
        error: { code: 'INTERNAL', message: 'Something went wrong.', requestId: 'req-1' },
      }),
    );
  });

  test('rejects an unknown code, a missing requestId and extra fields', () => {
    const validErrorBody = { code: 'NOT_FOUND', message: 'Not found.', requestId: 'req-1' };

    assert.equal(Value.Check(ErrorEnvelope, { error: { ...validErrorBody, code: 'NOPE' } }), false);
    assert.equal(Value.Check(ErrorEnvelope, { error: { code: 'NOT_FOUND', message: 'x' } }), false);
    assert.equal(Value.Check(ErrorEnvelope, { error: { ...validErrorBody, stack: 'at …' } }), false);
    assert.equal(Value.Check(ErrorEnvelope, { error: validErrorBody, status: 404 }), false);
  });
});
