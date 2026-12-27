import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

/** One log entry per request (TD §7), and the request id on every response. */
export const requestLogPlugin = fp(
  (app, _pluginOptions, done) => {
    app.addHook('onRequest', (request, reply, hookDone) => {
      setRequestIdHeader(request, reply);

      hookDone();
    });

    app.addHook('onResponse', (request, reply, hookDone) => {
      logCompletedRequest(request, reply);

      hookDone();
    });

    done();
  },
  { name: 'request-log' },
);

export function setRequestIdHeader(request: FastifyRequest, reply: FastifyReply) {
  reply.header('x-request-id', request.id);
}

export function logCompletedRequest(request: FastifyRequest, reply: FastifyReply) {
  const requestSummary = {
    method: request.method,
    // Without the query string, which can hold a WebSocket ticket or a search.
    path: request.url.split('?', 1)[0],
    statusCode: reply.statusCode,
    durationMs: Math.round(reply.elapsedTime),
  };

  const logLevel = reply.statusCode >= 500 ? 'error' : 'info';

  request.log[logLevel](requestSummary, 'request completed');
}
