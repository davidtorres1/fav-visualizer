import type { ErrorCode } from '@fav/shared';

interface ApiErrorFields {
  code: ErrorCode;
  /** 0 when the server couldn't be reached at all. */
  status: number;
  message: string;
  details?: unknown;
  requestId?: string | undefined;
}

/** Any failed API call, parsed from the error envelope (TD §7 "Web app"). */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;
  readonly requestId: string | undefined;

  constructor({ code, status, message, details, requestId }: ApiErrorFields) {
    super(message);

    this.code = code;
    this.status = status;
    this.details = details;
    this.requestId = requestId;
  }
}
