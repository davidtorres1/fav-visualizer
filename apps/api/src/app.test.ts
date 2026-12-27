import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { describe, test } from 'node:test';
import { setTimeout as sleepMs } from 'node:timers/promises';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { ErrorEnvelope } from '@fav/shared';
import type { InjectOptions } from 'fastify';
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { buildTestApp } from '../test/helpers/app.ts';
import { AppError } from './lib/app-error.ts';

const OkResponse = Type.Object({ ok: Type.Boolean() }, { additionalProperties: false });

const probeRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get('/probe/app-error', { config: { auth: 'none' }, schema: { response: { 200: OkResponse } } }, () => {
    throw new AppError('BOOKMARK_EXISTS', 409, 'A bookmark with this URL already exists.', { existingId: 'b1' });
  });

  app.get('/probe/crash', { config: { auth: 'none' }, schema: { response: { 200: OkResponse } } }, () => {
    throw new Error('secret internals');
  });

  app.get('/probe/throw-null', { config: { auth: 'none' }, schema: { response: { 200: OkResponse } } }, () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the handler must survive
    throw null;
  });

  app.get('/probe/param/:id', { config: { auth: 'none' }, schema: { response: { 200: OkResponse } } }, () => ({ ok: true }));

  app.get('/probe/leak', { config: { auth: 'none' }, schema: { response: { 200: OkResponse } } }, () => ({ ok: true, tokenHash: 'secret' }));

  app.post(
    '/probe/body',
    {
      config: { auth: 'none' },
      schema: {
        body: Type.Object(
          { name: Type.String(), id: Type.Optional(Type.String({ format: 'uuid' })) },
          { additionalProperties: false },
        ),
        response: { 200: OkResponse },
      },
    },
    () => ({ ok: true }),
  );

  app.post(
    '/probe/protected',
    { config: { auth: 'session' }, schema: { body: Type.Object({}), response: { 200: OkResponse } } },
    () => ({ ok: true }),
  );

  app.get(
    '/probe/query',
    {
      config: { auth: 'none' },
      schema: {
        querystring: Type.Object({ tag: Type.Array(Type.String()), limit: Type.Integer() }),
        response: { 200: Type.Object({ tag: Type.Array(Type.String()), limit: Type.Integer() }) },
      },
    },
    (request) => request.query,
  );
};

const { app, loggedLines } = await buildTestApp({}, { extraRoutes: probeRoutes });

describe('buildApp', () => {
  async function injectExpectingError(injectOptions: InjectOptions | string) {
    const response = await app.inject(injectOptions);

    const errorEnvelope = response.json<ErrorEnvelope>();

    assert.ok(Value.Check(ErrorEnvelope, errorEnvelope), response.body);
    assert.equal(response.headers['x-request-id'], errorEnvelope.error.requestId);

    return { response, responseError: errorEnvelope.error };
  }

  test('GET /healthz answers 200 when the DB does', async () => {
    const response = await app.inject('/healthz');

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok' });
    assert.ok(response.headers['x-request-id']);
  });

  test('an unknown route is a 404 envelope', async () => {
    const { response, responseError } = await injectExpectingError('/nope');

    assert.equal(response.statusCode, 404);
    assert.equal(responseError.code, 'NOT_FOUND');
  });

  test('an AppError keeps its code, status, message and details', async () => {
    const { response, responseError } = await injectExpectingError('/probe/app-error');

    assert.equal(response.statusCode, 409);
    assert.equal(responseError.code, 'BOOKMARK_EXISTS');
    assert.equal(responseError.message, 'A bookmark with this URL already exists.');
    assert.deepEqual(responseError.details, { existingId: 'b1' });
  });

  test('any other error is a generic 500, with the stack only in the log', async () => {
    const { response, responseError } = await injectExpectingError('/probe/crash');

    assert.equal(response.statusCode, 500);
    assert.equal(responseError.code, 'INTERNAL');
    assert.doesNotMatch(response.body, /secret internals|stack|app\.test/);

    const failureLog = loggedLines.find((loggedLine) => loggedLine.msg === 'request failed');

    assert.match(JSON.stringify(failureLog), /secret internals.*app\.test\.ts/);
    assert.equal(failureLog?.reqId, responseError.requestId);
  });

  test('validation failures list the path and message', async () => {
    const invalidBodies: [requestBody: object, expectedPath: string][] = [
      [{ name: 'a', extra: 1 }, '/extra'],
      [{}, '/name'],
      [{ name: 'a', id: 'not-a-uuid' }, '/id'],
    ];

    for (const [requestBody, expectedPath] of invalidBodies) {
      const { response, responseError } = await injectExpectingError({
        method: 'POST',
        url: '/probe/body',
        payload: requestBody,
      });

      assert.equal(response.statusCode, 400);
      assert.equal(responseError.code, 'VALIDATION_FAILED');

      const [firstIssue] = responseError.details as { path: string; message: string }[];

      assert.equal(firstIssue?.path, expectedPath);
      assert.ok(firstIssue?.message);
    }
  });

  test('malformed JSON is the client’s mistake, not a 500', async () => {
    const { response, responseError } = await injectExpectingError({
      method: 'POST',
      url: '/probe/body',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });

    assert.equal(response.statusCode, 400);
    assert.equal(responseError.code, 'VALIDATION_FAILED');
  });

  test('auth is checked before the body is parsed', async () => {
    const { responseError } = await injectExpectingError({
      method: 'POST',
      url: '/probe/protected',
      headers: { 'content-type': 'application/json' },
      payload: '{nope',
    });

    assert.equal(responseError.code, 'UNAUTHENTICATED');
  });

  test('errors from the router get the envelope and one log entry too', async () => {
    for (const malformedPath of ['/%zz', `/probe/param/${'a'.repeat(200)}`]) {
      loggedLines.length = 0;

      const { response, responseError } = await injectExpectingError(malformedPath);

      assert.equal(response.statusCode, 400);
      assert.equal(responseError.code, 'VALIDATION_FAILED');
      assert.deepEqual(
        loggedLines.map((loggedLine) => [loggedLine.msg, loggedLine.statusCode]),
        [['request completed', 400]],
      );
    }
  });

  test('a thrown null is a 500 envelope', async () => {
    const { response, responseError } = await injectExpectingError('/probe/throw-null');

    assert.equal(response.statusCode, 500);
    assert.equal(responseError.code, 'INTERNAL');
  });

  test('a client that hangs up while sending its body is not a server error', async () => {
    loggedLines.length = 0;

    await app.listen({ host: '127.0.0.1', port: 0 });

    const { port } = app.server.address() as AddressInfo;

    const clientSocket = connect(port, '127.0.0.1');

    await once(clientSocket, 'connect');

    clientSocket.write(
      'POST /probe/body HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{',
    );

    const [serverSideRequest] = (await once(app.server, 'request')) as [IncomingMessage];

    clientSocket.destroy();

    await new Promise((resolve) => serverSideRequest.once('close', resolve));

    // Nothing is sent to a closed socket, so there's no later event to wait for.
    await sleepMs(50);

    assert.equal(
      loggedLines.some((loggedLine) => loggedLine.msg === 'request failed'),
      false,
    );
  });

  test('the querystring is coerced, including one value into a list', async () => {
    const response = await app.inject('/probe/query?tag=css&limit=5');

    assert.deepEqual(response.json(), { tag: ['css'], limit: 5 });
  });

  test('fields outside the response schema are dropped', async () => {
    assert.deepEqual((await app.inject('/probe/leak')).json(), { ok: true });
  });

  test('logs one entry per request, without the query string', async () => {
    loggedLines.length = 0;

    await app.inject('/healthz?ticket=secret');

    assert.equal(loggedLines.length, 1);
    assert.equal(loggedLines[0]?.path, '/healthz');
    assert.equal(loggedLines[0]?.statusCode, 200);
    assert.doesNotMatch(JSON.stringify(loggedLines), /secret/);
  });
});

test('a route without a response schema fails buildApp', async () => {
  await assert.rejects(
    buildTestApp(
      {},
      {
        extraRoutes: async (probeApp) => {
          probeApp.get('/probe/no-schema', { config: { auth: 'none' } }, () => 'hi');
        },
      },
    ),
    /GET \/probe\/no-schema has no response schema/,
  );
});

test('a route that does not declare its auth fails buildApp', async () => {
  await assert.rejects(
    buildTestApp(
      {},
      {
        extraRoutes: async (probeApp) => {
          probeApp.get('/probe/no-auth', { schema: { response: { 200: OkResponse } } }, () => ({ ok: true }));
        },
      },
    ),
    /GET \/probe\/no-auth doesn't declare config\.auth/,
  );
});

test('GET /healthz answers 503 UNAVAILABLE when the DB is closed', async () => {
  const closedDbApp = await buildTestApp();

  await closedDbApp.db.end();

  const response = await closedDbApp.app.inject('/healthz');

  assert.equal(response.statusCode, 503);
  assert.equal(response.json<ErrorEnvelope>().error.code, 'UNAVAILABLE');
});
