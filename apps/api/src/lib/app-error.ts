import type { ERROR_STATUS, ErrorCode } from '@fav/shared';

/**
 * The only error type services throw on purpose (TD §7). The error handler
 * turns it into the envelope. `status` must match the code's entry in
 * `ERROR_STATUS`, which the compiler checks.
 */
export class AppError<SpecificCode extends ErrorCode = ErrorCode> extends Error {
  override name = 'AppError';
  readonly code: SpecificCode;
  readonly status: (typeof ERROR_STATUS)[SpecificCode];
  readonly details: unknown;

  constructor(
    errorCode: SpecificCode,
    httpStatus: (typeof ERROR_STATUS)[SpecificCode],
    errorMessage: string,
    errorDetails?: unknown,
  ) {
    super(errorMessage);

    this.code = errorCode;
    this.status = httpStatus;
    this.details = errorDetails;
  }
}
