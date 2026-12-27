import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ErrorEnvelope } from '@fav/shared';
import { buildTestApp, TEST_PASSWORD } from '../../../test/helpers/app.ts';
import { createSession } from '../../../test/helpers/seed.ts';
import type { App } from '../../app.ts';
import { hashSecret } from '../../lib/secrets.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

const { app, db, clock, loggedLines } = await buildTestApp();

const login = (password: string, targetApp: App = app) =>
  targetApp.inject({ method: 'POST', url: '/v1/auth/login', payload: { password } });

const getMe = (sessionSecret?: string) =>
  app.inject({
    url: '/v1/auth/me',
    cookies: sessionSecret === undefined ? {} : { [SESSION_COOKIE]: sessionSecret },
  });

describe('auth routes', () => {
  test('a login sets a safe cookie that /me accepts', async () => {
    const loginResponse = await login(TEST_PASSWORD);

    assert.equal(loginResponse.statusCode, 204);
    assert.equal(loginResponse.body, '');

    const [sessionCookie] = loginResponse.cookies;

    assert.equal(sessionCookie?.name, SESSION_COOKIE);
    assert.equal(sessionCookie.httpOnly, true);
    assert.equal(sessionCookie.secure, true);
    assert.equal(sessionCookie.sameSite, 'Lax');
    assert.equal(sessionCookie.path, '/');
    assert.equal(sessionCookie.expires?.getTime(), clock.now().getTime() + 30 * DAY_MS);

    assert.equal((await getMe(sessionCookie.value)).statusCode, 204);
  });

  test('neither the database nor the log holds the password or the raw session', async () => {
    const [sessionCookie] = (await login(TEST_PASSWORD)).cookies;

    const [storedSession] = await db<{ rowText: string }[]>`
      select sessions::text as row_text from sessions
      where id_hash = ${hashSecret(sessionCookie!.value)}`;

    assert.ok(storedSession);

    const storedAndLogged = storedSession.rowText + JSON.stringify(loggedLines);

    assert.ok(!storedAndLogged.includes(sessionCookie!.value));
    assert.ok(!storedAndLogged.includes(Buffer.from(sessionCookie!.value).toString('hex')));
    assert.ok(!storedAndLogged.includes(TEST_PASSWORD));
  });

  test('a wrong password is 401 INVALID_CREDENTIALS, without a cookie', async () => {
    const loginResponse = await login('wrong');

    assert.equal(loginResponse.statusCode, 401);
    assert.equal(loginResponse.json<ErrorEnvelope>().error.code, 'INVALID_CREDENTIALS');
    assert.equal(loginResponse.cookies.length, 0);
  });

  test('a missing password is 400', async () => {
    const loginResponse = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: {} });

    assert.equal(loginResponse.json<ErrorEnvelope>().error.code, 'VALIDATION_FAILED');
  });

  test('no cookie, or an unknown one, is 401 UNAUTHENTICATED', async () => {
    for (const sessionSecret of [undefined, '', 'made-up']) {
      const meResponse = await getMe(sessionSecret);

      assert.equal(meResponse.statusCode, 401);
      assert.equal(meResponse.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');
    }
  });

  test('a session stops working when it expires, and the next login deletes it', async () => {
    const expiresAt = new Date(clock.now().getTime() + DAY_MS);

    const sessionSecret = await createSession(db, { expiresAt });

    clock.advance(DAY_MS - 1);

    assert.equal((await getMe(sessionSecret)).statusCode, 204);

    clock.advance(1);

    const expiredResponse = await getMe(sessionSecret);

    assert.equal(expiredResponse.statusCode, 401);
    assert.equal(expiredResponse.json<ErrorEnvelope>().error.code, 'UNAUTHENTICATED');

    await login(TEST_PASSWORD);

    assert.equal((await db`select 1 from sessions where id_hash = ${hashSecret(sessionSecret)}`).length, 0);
  });

  test('logout ends only that session', async () => {
    const [closedSession, otherSession] = [await createSession(db), await createSession(db)];

    const logoutResponse = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      cookies: { [SESSION_COOKIE]: closedSession },
    });

    assert.equal(logoutResponse.statusCode, 204);
    assert.equal(logoutResponse.cookies[0]?.value, '');
    assert.equal((await getMe(closedSession)).statusCode, 401);
    assert.equal((await getMe(otherSession)).statusCode, 204);
  });

  test('logout without a session is still 204', async () => {
    assert.equal((await app.inject({ method: 'POST', url: '/v1/auth/logout' })).statusCode, 204);
  });
});

test('the 11th quick login attempt is 429 with Retry-After', async () => {
  const { app: limitedApp } = await buildTestApp();

  for (let attemptNumber = 1; attemptNumber <= 10; attemptNumber++) {
    assert.equal((await login('wrong', limitedApp)).statusCode, 401, `attempt ${attemptNumber}`);
  }

  const limitedResponse = await login(TEST_PASSWORD, limitedApp);

  assert.equal(limitedResponse.statusCode, 429);
  assert.equal(limitedResponse.json<ErrorEnvelope>().error.code, 'RATE_LIMITED');
  assert.ok(Number(limitedResponse.headers['retry-after']) > 0);
});
