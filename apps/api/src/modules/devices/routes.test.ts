import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { Device, DeviceList, ErrorEnvelope, PairingCodeResponse, PairResponse } from '@fav/shared';
import type { LightMyRequestResponse } from 'fastify';
import { Type } from 'typebox';
import { buildTestApp } from '../../../test/helpers/app.ts';
import { createDevice, createSession } from '../../../test/helpers/seed.ts';
import { asOwnerOf } from '../../../test/helpers/test-db.ts';
import { newId } from '../../lib/ids.ts';
import { SESSION_COOKIE } from '../../plugins/auth.ts';

// Stands in for the sync routes, which arrive in task 2.5.
const probeRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/probe/device',
    { config: { auth: 'device' }, schema: { response: { 200: Type.Object({ deviceId: Type.String() }) } } },
    (request) => ({ deviceId: request.deviceId }),
  );

  app.get(
    '/probe/session',
    { config: { auth: 'session' }, schema: { response: { 200: Type.Object({ deviceId: Type.String() }) } } },
    (request) => ({ deviceId: request.deviceId }),
  );
};

const { app, db, clock, loggedLines } = await buildTestApp({}, { extraRoutes: probeRoutes });

const webCookies = { [SESSION_COOKIE]: await createSession(db) };

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

const callAsWeb = (method: HttpMethod, url: string, payload?: object) =>
  app.inject({ method, url, cookies: webCookies, ...(payload && { payload }) });

const callAsDevice = (deviceToken: string, url = '/probe/device', method: HttpMethod = 'GET') =>
  app.inject({ method, url, headers: { authorization: `Bearer ${deviceToken}` } });

/** Each call comes from another address, so tests don't share a rate limit. */
let callerNumber = 0;

const pair = (pairingCode: string, remoteAddress = `10.0.0.${++callerNumber}`) =>
  app.inject({
    method: 'POST',
    url: '/v1/devices/pair',
    remoteAddress,
    payload: { code: pairingCode, name: 'Work laptop', browser: 'brave', extensionVersion: '1.0.0' },
  });

async function newCode(): Promise<PairingCodeResponse> {
  const codeResponse = await callAsWeb('POST', '/v1/devices/pairing-codes');

  assert.equal(codeResponse.statusCode, 200);

  return codeResponse.json<PairingCodeResponse>();
}

function assertError(response: LightMyRequestResponse, expectedStatus: number, expectedCode: string) {
  assert.equal(response.statusCode, expectedStatus, response.body);
  assert.equal(response.json<ErrorEnvelope>().error.code, expectedCode);
}

describe('pairing', () => {
  test('a valid code gives a working token, a device and its browser source', async () => {
    const { code, expiresAt } = await newCode();

    assert.equal(new Date(expiresAt).getTime(), clock.now().getTime() + 10 * 60 * 1000);

    const pairResponse = await pair(code);

    assert.equal(pairResponse.statusCode, 200);

    const { deviceId, token } = pairResponse.json<PairResponse>();

    assert.deepEqual((await callAsDevice(token)).json(), { deviceId });

    const deviceSources = await db<{ kind: string; name: string }[]>`
      select kind, name from sources where device_id = ${deviceId}`;

    assert.deepEqual(
      deviceSources.map((deviceSource) => ({ ...deviceSource })),
      [{ kind: 'browser', name: 'Work laptop' }],
    );
  });

  test('a code works once', async () => {
    const { code } = await newCode();

    assert.equal((await pair(code)).statusCode, 200);

    assertError(await pair(code), 400, 'PAIRING_CODE_INVALID');
  });

  test('two browsers using one code at the same time: only one pairs', async () => {
    const { code } = await newCode();

    const statusCodes = (await Promise.all([pair(code), pair(code)])).map((response) => response.statusCode);

    assert.deepEqual(statusCodes.toSorted(), [200, 400]);
  });

  test('a failure halfway leaves the code usable and no device behind', async () => {
    const { code } = await newCode();

    const countDevices = async () => (await db`select 1 from devices`).length;

    const devicesBefore = await countDevices();

    await asOwnerOf(db, (ownerPool) => ownerPool`alter table sources add constraint sources_fault check (false) not valid`);

    try {
      assertError(await pair(code), 500, 'INTERNAL');
    } finally {
      await asOwnerOf(db, (ownerPool) => ownerPool`alter table sources drop constraint sources_fault`);
    }

    assert.equal(await countDevices(), devicesBefore);
    assert.equal((await pair(code)).statusCode, 200);
  });

  test('asking for a code deletes expired ones', async () => {
    await newCode();

    clock.advance(10 * 60 * 1000);

    await newCode();

    assert.equal((await db`select 1 from pairing_codes where expires_at <= ${clock.now()}`).length, 0);
  });

  test('an expired code is refused', async () => {
    const { code } = await newCode();

    clock.advance(11 * 60 * 1000);

    assertError(await pair(code), 400, 'PAIRING_CODE_INVALID');
  });

  test('an unknown code is refused, and a lowercase one without the dash works', async () => {
    assertError(await pair('AAAA-2222'), 400, 'PAIRING_CODE_INVALID');

    const { code } = await newCode();

    assert.equal((await pair(code.toLowerCase().replace('-', ''))).statusCode, 200);
  });

  test('neither the code nor the token is stored or logged as is', async () => {
    const { code } = await newCode();

    const { token } = (await pair(code)).json<PairResponse>();

    await callAsDevice(token);

    const [storedRows] = await db<{ rowText: string }[]>`
      select concat((select string_agg(devices::text, ' ') from devices),
                    (select string_agg(pairing_codes::text, ' ') from pairing_codes)) as row_text`;

    const storedAndLogged = storedRows!.rowText + JSON.stringify(loggedLines);

    for (const rawSecret of [code, token]) {
      assert.ok(!storedAndLogged.includes(rawSecret));
      assert.ok(!storedAndLogged.includes(Buffer.from(rawSecret).toString('hex')));
    }
  });

  test('guessing codes is rate-limited', async () => {
    for (let attemptNumber = 1; attemptNumber <= 10; attemptNumber++) {
      assert.equal((await pair('AAAA-2222', '10.1.1.1')).statusCode, 400);
    }

    assertError(await pair('AAAA-2222', '10.1.1.1'), 429, 'RATE_LIMITED');
  });
});

describe('device authentication', () => {
  test('a missing, malformed or unknown token is 401 UNAUTHENTICATED', async () => {
    const { deviceToken } = await createDevice(db);

    for (const authorization of [undefined, 'Bearer', 'Bearer nope', deviceToken, `Basic ${deviceToken}`]) {
      const response = await app.inject({ url: '/probe/device', headers: authorization ? { authorization } : {} });

      assertError(response, 401, 'UNAUTHENTICATED');
    }
  });

  test('a session cannot call a device route, and a token cannot call a web route', async () => {
    const { deviceToken, deviceId } = await createDevice(db);

    assertError(await callAsWeb('GET', '/probe/device'), 401, 'UNAUTHENTICATED');
    assertError(await callAsDevice(deviceToken, '/v1/devices'), 401, 'UNAUTHENTICATED');
    assertError(await callAsDevice(deviceToken, `/v1/devices/${deviceId}`, 'DELETE'), 401, 'UNAUTHENTICATED');
    assertError(await callAsDevice(deviceToken, `/v1/devices/${deviceId}`, 'PATCH'), 401, 'UNAUTHENTICATED');
    assertError(await callAsDevice(deviceToken, '/v1/devices/pairing-codes', 'POST'), 401, 'UNAUTHENTICATED');
  });

  test('reading request.deviceId outside a device route is an error, not an empty id', async () => {
    assertError(await callAsWeb('GET', '/probe/session'), 500, 'INTERNAL');
  });

  test('last_seen_at moves at most once a minute', async () => {
    const { deviceToken, deviceId } = await createDevice(db);

    const readLastSeen = async () => {
      const [deviceRow] = await db<{ lastSeenAt: Date }[]>`
        select last_seen_at from devices where id = ${deviceId}`;

      return deviceRow?.lastSeenAt.getTime();
    };

    const firstSeen = clock.now().getTime();

    await callAsDevice(deviceToken);

    clock.advance(59_000);

    await callAsDevice(deviceToken);

    assert.equal(await readLastSeen(), firstSeen);

    clock.advance(1_000);

    await callAsDevice(deviceToken);

    assert.equal(await readLastSeen(), firstSeen + 60_000);
  });
});

describe('device management', () => {
  test('lists devices without their token hash', async () => {
    const { deviceId, deviceToken } = await createDevice(db, { name: 'Listed' });

    await callAsDevice(deviceToken);

    const listResponse = await callAsWeb('GET', '/v1/devices');

    const listedDevice = listResponse.json<DeviceList>().items.find((device) => device.id === deviceId);

    assert.equal(listedDevice?.name, 'Listed');
    assert.equal(listedDevice.pendingOps, 0);
    assert.equal(listedDevice.lastSeenAt, clock.now().toISOString());
    assert.equal(listedDevice.revokedAt, undefined);
    assert.doesNotMatch(listResponse.body, /token|hash/i);
  });

  test('renames the device and its source', async () => {
    const { deviceId, sourceId } = await createDevice(db);

    const renameResponse = await callAsWeb('PATCH', `/v1/devices/${deviceId}`, { name: 'Home' });

    assert.equal(renameResponse.json<Device>().name, 'Home');

    const [renamedSource] = await db<{ name: string }[]>`select name from sources where id = ${sourceId}`;

    assert.equal(renamedSource?.name, 'Home');
  });

  test('a revoked device’s token is 401 DEVICE_REVOKED, and revoking again changes nothing', async () => {
    const { deviceId, deviceToken } = await createDevice(db);

    assert.equal((await callAsWeb('DELETE', `/v1/devices/${deviceId}`)).statusCode, 204);

    const revokedAt = clock.now().toISOString();

    assertError(await callAsDevice(deviceToken), 401, 'DEVICE_REVOKED');

    clock.advance(1_000);

    assert.equal((await callAsWeb('DELETE', `/v1/devices/${deviceId}`)).statusCode, 204);

    const deviceList = (await callAsWeb('GET', '/v1/devices')).json<DeviceList>();

    assert.equal(deviceList.items.find((device) => device.id === deviceId)?.revokedAt, revokedAt);
  });

  test('an unknown device id is 404, and one that is not a uuid is 400', async () => {
    assertError(await callAsWeb('PATCH', `/v1/devices/${newId()}`, { name: 'x' }), 404, 'NOT_FOUND');
    assertError(await callAsWeb('DELETE', `/v1/devices/${newId()}`), 404, 'NOT_FOUND');
    assertError(await callAsWeb('DELETE', '/v1/devices/7'), 400, 'VALIDATION_FAILED');
  });
});
