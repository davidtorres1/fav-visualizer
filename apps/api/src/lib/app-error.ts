import type { ERROR_STATUS, ErrorCode } from '@fav/shared';

/**
 * The only error type services throw on purpose (TD §7). The error handler
 * turns it into the envelope. `status` must match the code's entry in
 * `ERROR_STATUS`, which the compiler checks.
 */
export class AppError<C extends ErrorCode = ErrorCode> extends Error {
  override name = 'AppError';
  readonly code: C;
  readonly status: (typeof ERROR_STATUS)[C];
  readonly details: unknown;

  constructor(code: C, status: (typeof ERROR_STATUS)[C], message: string, details?: unknown) {
    super(message);

    this.code = code;
    this.status = status;
    this.details = details;
  }
}
