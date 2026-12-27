import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchedPage } from '../../../test/helpers/fakes.ts';
import type { FetchErrorKind } from '../../lib/http-fetcher.ts';
import { classify, type LinkOutcome } from './classify.ts';

const PAGE = 'https://example.com/post/1';

const classifyAnswer = (originalUrl: string, finalUrl: string, status = 200, html = '<title>A page</title>') =>
  classify(originalUrl, fetchedPage(html, { finalUrl, status }));

test('by status', () => {
  const outcomesByStatus: [number, LinkOutcome][] = [
    [200, 'ok'],
    [204, 'ok'],
    [404, 'http_error'],
    [410, 'http_error'],
    [500, 'http_error'],
    [503, 'http_error'],
    // The page may be there for a person.
    [401, 'ok'],
    [403, 'ok'],
    [429, 'ok'],
    [999, 'ok'],
  ];

  for (const [status, expectedOutcome] of outcomesByStatus) {
    assert.equal(classifyAnswer(PAGE, PAGE, status), expectedOutcome, String(status));
  }
});

test('by where it redirects', () => {
  const outcomesByRedirect: [originalUrl: string, finalUrl: string, LinkOutcome][] = [
    ['http://example.com/post/1', PAGE, 'ok'],
    [PAGE, 'https://www.example.com/blog/post-1', 'ok'],
    [PAGE, 'https://example.com/', 'homepage_redirect'],
    [PAGE, 'https://www.example.com', 'homepage_redirect'],
    ['https://example.com/?p=123', 'https://example.com/', 'homepage_redirect'],
    ['https://example.com/', 'https://www.example.com/', 'ok'],
    ['https://example.com/?utm_source=newsletter', 'https://example.com/', 'ok'],
    ['https://example.com/en/', 'https://example.com/', 'ok'],
    [PAGE, 'https://example.com/?ref=404', 'homepage_redirect'],
    ['https://example.com/index.php', 'https://example.com/', 'ok'],
    ['https://example.com/', 'https://example.com/en/welcome', 'ok'],
    [PAGE, 'https://other.example/post/1', 'offsite_redirect'],
    ['https://alice.github.io/a', 'https://bob.github.io/a', 'offsite_redirect'],
    [PAGE, 'https://www.sedoparking.com/example.com', 'parked'],
    [PAGE, 'https://www.hugedomains.com/domain_profile.cfm?d=example', 'parked'],
    ['https://sedo.com/about', 'https://sedo.com/about', 'ok'],
    [PAGE, 'https://accounts.google.com/v3/signin', 'ok'],
    [PAGE, 'https://example.com/login?next=/post/1', 'ok'],
    [PAGE, 'https://other.example/authors/1', 'offsite_redirect'],
  ];

  for (const [originalUrl, finalUrl, expectedOutcome] of outcomesByRedirect) {
    assert.equal(classifyAnswer(originalUrl, finalUrl), expectedOutcome, `${originalUrl} → ${finalUrl}`);
  }

  assert.equal(classifyAnswer(PAGE, 'https://other.example/gone', 404), 'http_error');
});

test('a parked page at the address itself', () => {
  const parkedPages = [
    '<script src="//www.sedoparking.com/frmpark/example.com/x.js"></script>',
    '<html><title>example.com is for sale</title></html>',
    '<title>This domain may be for sale!</title>',
    '<script src="https://img1.wsimg.com/parking-lander/static/js/main.js"></script>',
  ];

  for (const parkedPage of parkedPages) {
    assert.equal(classifyAnswer(PAGE, PAGE, 200, parkedPage), 'parked', parkedPage);
  }

  const ordinaryPages = [
    '<title>How sedoparking.com works</title><p>sedoparking.com and parkingcrew.net</p>',
    '<title>Houses for sale in Lisbon</title>',
    `<script src="//www.sedoparking.com/x.js"></script>${'long article '.repeat(10_000)}`,
  ];

  for (const ordinaryPage of ordinaryPages) {
    assert.equal(classifyAnswer(PAGE, PAGE, 200, ordinaryPage), 'ok', ordinaryPage.slice(0, 80));
  }
});

test('by why there is no answer', () => {
  const classifyError = (originalUrl: string, errorKind: FetchErrorKind) =>
    classify(originalUrl, { outcome: 'error', errorKind, message: '', finalUrl: originalUrl, redirectChain: [] });

  assert.equal(classifyError(PAGE, 'dns'), 'dns_error');
  assert.equal(classifyError(PAGE, 'timeout'), 'timeout');
  assert.equal(classifyError(PAGE, 'connection'), 'connection_error');
  assert.equal(classifyError(PAGE, 'tls'), 'connection_error');
  assert.equal(classifyError(PAGE, 'too_many_redirects'), 'connection_error');

  // The server can't see these, but the user's browser can.
  assert.equal(classifyError('http://192.168.1.1/admin', 'blocked_address'), 'ok');
  assert.equal(classifyError('http://nas/files', 'dns'), 'ok');
  assert.equal(classifyError('http://printer.local/', 'dns'), 'ok');
});

test('pages about a sale, or that link to a domain shop, are not parked', () => {
  const ordinaryPages = [
    '<title>My house is for sale</title>',
    '<title>What to do when your domain is for sale - Blog</title>',
    '<title>Tools</title><a href="https://www.bodis.com/">Bodis</a>',
  ];

  for (const ordinaryPage of ordinaryPages) {
    assert.equal(classifyAnswer(PAGE, PAGE, 200, ordinaryPage), 'ok', ordinaryPage);
  }
});
