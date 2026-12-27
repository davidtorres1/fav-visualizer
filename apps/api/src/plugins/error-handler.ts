import type { ErrorCode, ErrorEnvelope } from '@fav/shared';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../lib/app-error.ts';
import { logCompletedRequest, setRequestIdHeader } from './request-log.ts';

interface ErrorResponse {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
}

/** Maps every error to the shared envelope (TD §7). */
export const errorHandlerPlugin = fp(
  (app, _pluginOptions, done) => {
    app.setErrorHandler((thrownError, request, reply) => {
      const errorResponse = toErrorResponse(thrownError);

      // 4xx is part of the request's own log entry; only 5xx needs the stack.
      if (errorResponse.status >= 500) {
        request.log.error({ err: thrownError }, 'request failed');
      }

      return sendErrorEnvelope(request, reply, errorResponse);
    });

    app.setNotFoundHandler((request, reply) =>
      sendErrorEnvelope(request, reply, { status: 404, code: 'NOT_FOUND', message: 'Route not found.' }),
    );

    done();
  },
  { name: 'error-handler' },
);

/**
 * Fastify's `frameworkErrors` option: errors its router finds before any route
 * or hook runs (a malformed URL, a path param that is too long).
 */
export function handleRouterError(routerError: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  setRequestIdHeader(request, reply);

  void sendErrorEnvelope(request, reply, toErrorResponse(routerError));

  logCompletedRequest(request, reply);
}

const INTERNAL_ERROR: ErrorResponse = { status: 500, code: 'INTERNAL', message: 'Something went wrong.' };

function toErrorResponse(thrownError: unknown): ErrorResponse {
  if (thrownError instanceof AppError) {
    const appError = thrownError as AppError;

    return {
      status: appError.status,
      code: appError.code,
      message: appError.message,
      details: appError.details,
    };
  }

  // Code can throw anything, `null` included.
  if (!(thrownError instanceof Error)) {
    return INTERNAL_ERROR;
  }

  const fastifyError = thrownError as Partial<FastifyError> & Error;

  if (fastifyError.validation) {
    const requestPart = fastifyError.validationContext ?? 'request';

    return {
      status: 400,
      code: 'VALIDATION_FAILED',
      message: `The ${requestPart} is not valid.`,
      details: fastifyError.validation.map((validationIssue) => ({
        path: issuePath(validationIssue),
        message: validationIssue.message ?? 'is not valid',
      })),
    };
  }

  // The request's own fault: malformed JSON, body too large, wrong content type
  // (`FST_…`), or a client that hung up while sending its body (`ECONNRESET`).
  const isRequestError =
    (fastifyError.code?.startsWith('FST_') || fastifyError.code === 'ECONNRESET') &&
    fastifyError.statusCode !== undefined &&
    fastifyError.statusCode >= 400 &&
    fastifyError.statusCode < 500;

  if (isRequestError) {
    return {
      status: 400,
      code: 'VALIDATION_FAILED',
      message: 'The request is not valid.',
      details: [{ path: '', message: thrownError.message }],
    };
  }

  return INTERNAL_ERROR;
}

type ValidationIssue = NonNullable<FastifyError['validation']>[number];

/** Points at the offending field itself, also when it's missing or unknown. */
function issuePath({ instancePath, params }: ValidationIssue): string {
  const namedProperty = params.missingProperty ?? params.additionalProperty;

  return typeof namedProperty === 'string' ? `${instancePath}/${namedProperty}` : instancePath;
}

function sendErrorEnvelope(
  request: FastifyRequest,
  reply: FastifyReply,
  { status, code, message, details }: ErrorResponse,
) {
  const errorEnvelope: ErrorEnvelope = {
    error: { code, message, ...(details === undefined ? {} : { details }), requestId: request.id },
  };

  // Serialized here, so a route's own response schema can't drop or reject fields.
  return reply
    .code(status)
    .type('application/json; charset=utf-8')
    .serializer((envelope: unknown) => JSON.stringify(envelope))
    .send(errorEnvelope);
}
