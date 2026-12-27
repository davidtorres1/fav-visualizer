import { Type, type Static } from 'typebox';

/** Every error code a client can branch on, with its HTTP status (TD §7). */
export const ERROR_STATUS = {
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
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS;

export const ERROR_CODES = Object.keys(ERROR_STATUS) as ErrorCode[];

export const ErrorCodeSchema = Type.Enum(ERROR_CODES);

/**
 * The body of every non-2xx response. `details` depends on the code:
 * `[{ path, message }]` for VALIDATION_FAILED, `{ existingId }` for the
 * `*_EXISTS` conflicts.
 */
export const ErrorEnvelope = Type.Object(
  {
    error: Type.Object(
      {
        code: ErrorCodeSchema,
        message: Type.String(),
        details: Type.Optional(Type.Unknown()),
        requestId: Type.String(),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

export type ErrorEnvelope = Static<typeof ErrorEnvelope>;
