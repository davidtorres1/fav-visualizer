import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { startTestHttpServer } from '../../test/helpers/test-http-server.ts';
import { waitUntil } from '../../test/helpers/wait-until.ts';
import type { FetchErrorKind } from './http-fetcher.ts';
import { createSafeFetcher, type SafeFetchOptions } from './safe-fetch.ts';

const MEGABYTE = 1024 * 1024;

let requestCount = 0;

let closedEndlessCount = 0;

let lastHeaders: IncomingHttpHeaders = {};

const { host, origin, port } = await startTestHttpServer({
  '/page': (request, response) => {
    requestCount += 1;

    lastHeaders = request.headers;

    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Hello</p>');
  },
  // `/hop?left=2` → `/hop?left=1` → `/page`
  '/hop': (request, response) => {
    const hopsLeft = Number(new URL(request.url!, origin).searchParams.get('left'));

    response.writeHead(302, { Location: hopsLeft > 1 ? `/hop?left=${hopsLeft - 1}` : '/page' }).end('Moved');
  },
  '/redirect': (request, response) => {
    response.writeHead(301, { Location: new URL(request.url!, origin).searchParams.get('to')! }).end();
  },
  '/redirect-raw': (request, response) => {
    const { searchParams } = new URL(request.url!, origin);

    // One byte per character, as they go over the wire.
    const rawLocation = Buffer.from('/café', searchParams.get('as') as BufferEncoding).toString('latin1');

    response.writeHead(Number(searchParams.get('status')), { Location: rawLocation }).end();
  },
  '/endless': (_request, response) => {
    const writeMore = () => {
      let hasRoom = !response.destroyed;

      while (hasRoom) {
        hasRoom = response.write(Buffer.alloc(MEGABYTE, 'a'));
      }
    };

    response.on('drain', writeMore);

    response.on('close', () => {
      closedEndlessCount += 1;
    });

    writeMore();
  },
  '/redirect-nowhere': (_request, response) => {
    response.writeHead(302).end('No location');
  },
  '/big': (_request, response) => {
    response.end(Buffer.alloc(3 * MEGABYTE, 'a'));
  },
  '/exact': (_request, response) => {
    response.end(Buffer.alloc(2 * MEGABYTE, 'a'));
  },
  '/zipped': (_request, response) => {
    response.writeHead(200, { 'Content-Encoding': 'gzip' }).end(gzipSync('Unzipped'));
  },
  '/zip-bomb': (_request, response) => {
    response.writeHead(200, { 'Content-Encoding': 'gzip' }).end(gzipSync(Buffer.alloc(50 * MEGABYTE)));
  },
  '/silent': () => {},
  '/slow-body': (_request, response) => {
    response.write('Start');
  },
  '/broken-body': (_request, response) => {
    response.writeHead(200, { 'Content-Length': 100 });

    response.write('Start');

    setTimeout(() => response.destroy(), 20);
  },
});

const testFetcher = createSafeFetcher({ allowedHosts: [host] });

async function fetchError(url: string, fetcherOptions: SafeFetchOptions = {}) {
  const fetchResult = await createSafeFetcher({ allowedHosts: [host], ...fetcherOptions }).fetch(url);

  assert.equal(fetchResult.outcome, 'error');

  return fetchResult;
}

async function fetchResponse(path: string, method: 'GET' | 'HEAD' = 'GET') {
  const fetchResult = await testFetcher.fetch(`${origin}${path}`, { method });

  assert.equal(fetchResult.outcome, 'response');

  return fetchResult;
}

test('returns the page, asked for as a browser would', async () => {
  const pageResponse = await fetchResponse('/page');

  assert.equal(pageResponse.status, 200);
  assert.equal(pageResponse.finalUrl, `${origin}/page`);
  assert.deepEqual(pageResponse.redirectChain, []);
  assert.equal(pageResponse.headers['content-type'], 'text/html');
  assert.equal(pageResponse.body.toString(), '<p>Hello</p>');
  assert.equal(pageResponse.isTruncated, false);
  assert.match(lastHeaders['user-agent']!, /^Mozilla\/5\.0 .*Chrome/);
});

test('an error status is a response too', async () => {
  const missingResponse = await fetchResponse('/missing');

  assert.equal(missingResponse.status, 404);
  assert.equal(missingResponse.body.toString(), 'Not found');
});

test('HEAD brings no body', async () => {
  const headResponse = await fetchResponse('/page', 'HEAD');

  assert.equal(headResponse.status, 200);
  assert.equal(headResponse.body.length, 0);
});

test('follows 5 redirects, not 6', async () => {
  const pageResponse = await fetchResponse('/hop?left=5');

  assert.equal(pageResponse.finalUrl, `${origin}/page`);
  assert.deepEqual(
    pageResponse.redirectChain,
    [5, 4, 3, 2, 1].map((hopsLeft) => ({ url: `${origin}/hop?left=${hopsLeft}`, status: 302 })),
  );

  requestCount = 0;

  const failedFetch = await fetchError(`${origin}/hop?left=6`);

  assert.equal(failedFetch.errorKind, 'too_many_redirects');
  assert.equal(failedFetch.redirectChain.length, 5);
  assert.equal(requestCount, 0);
});

test('a redirect to nowhere is the answer itself', async () => {
  const pageResponse = await fetchResponse('/redirect-nowhere');

  assert.equal(pageResponse.status, 302);
  assert.equal(pageResponse.body.toString(), 'No location');
});

test('cuts a body at 2 MB, also when it only grows after unzipping', async () => {
  for (const path of ['/big', '/zip-bomb']) {
    const bigResponse = await fetchResponse(path);

    assert.equal(bigResponse.body.length, 2 * MEGABYTE);
    assert.equal(bigResponse.isTruncated, true);
  }

  const exactResponse = await fetchResponse('/exact');

  assert.equal(exactResponse.body.length, 2 * MEGABYTE);
  assert.equal(exactResponse.isTruncated, false);
});

test('stops an endless body, and leaves no connection behind', async () => {
  const endlessResponse = await fetchResponse('/endless');

  assert.equal(endlessResponse.body.length, 2 * MEGABYTE);
  assert.equal(endlessResponse.isTruncated, true);

  await waitUntil(() => {
    assert.equal(closedEndlessCount, 1);
  });
});

test('follows every kind of redirect, also to an address with raw accents', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const missingResponse = await fetchResponse(`/redirect-raw?as=utf8&status=${status}`);

    assert.equal(missingResponse.finalUrl, `${origin}/caf%C3%A9`);
  }

  const oldResponse = await fetchResponse('/redirect-raw?as=latin1&status=302');

  assert.equal(oldResponse.finalUrl, `${origin}/caf%C3%A9`);
});

test('unzips the body', async () => {
  assert.equal((await fetchResponse('/zipped')).body.toString(), 'Unzipped');
});

test('gives up on a slow site, before or during the body', async () => {
  for (const path of ['/silent', '/slow-body']) {
    const startTime = performance.now();

    const failedFetch = await fetchError(`${origin}${path}`, { timeoutMs: 200 });

    assert.equal(failedFetch.errorKind, 'timeout');
    assert.ok(performance.now() - startTime < 3_000);
  }
});

test('a slow DNS server counts as time too', async () => {
  const failedFetch = await fetchError('http://slow.example', {
    timeoutMs: 100,
    lookupAddresses: () => new Promise(() => {}),
  });

  assert.equal(failedFetch.errorKind, 'timeout');
});

test('refuses addresses inside this machine or its network, however they are written', async () => {
  const privateUrls = [
    'http://127.0.0.1',
    `http://127.0.0.1:${port + 1}/`,
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f.0.0.1/',
    'http://0.0.0.0/',
    'http://10.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[fd00:ec2::254]/',
    `http://localhost:${port}/page`,
  ];

  for (const privateUrl of privateUrls) {
    assert.equal((await fetchError(privateUrl)).errorKind, 'blocked_address', privateUrl);
  }
});

test('refuses a redirect to such an address', async () => {
  requestCount = 0;

  for (const privateUrl of ['http://169.254.169.254/', 'http://192.168.1.1/', `http://localhost:${port}/page`]) {
    const failedFetch = await fetchError(`${origin}/redirect?to=${encodeURIComponent(privateUrl)}`);

    assert.equal(failedFetch.errorKind, 'blocked_address');
    assert.equal(failedFetch.finalUrl, privateUrl);
    assert.equal(failedFetch.redirectChain.length, 1);
  }

  assert.equal(requestCount, 0);
});

test('refuses a name when any of its addresses is private', async () => {
  requestCount = 0;

  const failedFetch = await fetchError(`http://rebind.example:${port}/page`, {
    lookupAddresses: async () => [
      { address: '127.0.0.1', family: 4 },
      { address: '93.184.215.14', family: 4 },
    ],
  });

  assert.equal(failedFetch.errorKind, 'blocked_address');
  assert.equal(requestCount, 0);
});

test('says what kind of failure it was', async () => {
  const plainServer = createServer((socket) => socket.end('This is not HTTP\r\n\r\n')).listen(0, '127.0.0.1');

  await once(plainServer, 'listening');

  const plainHost = `127.0.0.1:${(plainServer.address() as AddressInfo).port}`;

  const expectedKinds: [url: string, errorKind: FetchErrorKind][] = [
    ['http://missing.example/', 'dns'],
    ['http://empty.example/', 'dns'],
    [`http://${plainHost}/`, 'connection'],
    [`https://${host}/`, 'tls'],
    [`${origin}/broken-body`, 'connection'],
    ['ftp://files.example/', 'invalid_url'],
    ['not a url', 'invalid_url'],
    [`${origin}/redirect?to=${encodeURIComponent('file:///etc/passwd')}`, 'invalid_url'],
    [`${origin}/redirect?to=${encodeURIComponent('http://[broken')}`, 'invalid_url'],
  ];

  for (const [url, errorKind] of expectedKinds) {
    const failedFetch = await fetchError(url, {
      allowedHosts: [host, plainHost],
      lookupAddresses: async (hostname) => {
        if (hostname === 'missing.example') {
          throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
        }

        return [];
      },
    });

    assert.equal(failedFetch.errorKind, errorKind, url);
    assert.notEqual(failedFetch.message, '');
  }

  plainServer.close();

  // Nobody listens there now.
  assert.equal((await fetchError(`http://${plainHost}/`, { allowedHosts: [plainHost] })).errorKind, 'connection');
});

test('a password in the address is not sent, nor returned', async () => {
  const fetchResult = await testFetcher.fetch(`http://me:secret@${host}/page`);

  assert.equal(fetchResult.finalUrl, `${origin}/page`);
  assert.equal(lastHeaders.authorization, undefined);
});
