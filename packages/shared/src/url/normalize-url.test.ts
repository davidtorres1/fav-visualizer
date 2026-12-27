import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { normalizeUrl, TRACKING_PARAMS, type NormalizeUrlFailure } from './normalize-url.ts';

const expectedKeys: [rawUrl: string, expectedKey: string][] = [
  // scheme
  ['https://example.com/a', 'example.com/a'],
  ['http://example.com/a', 'example.com/a'],
  ['HTTPS://example.com/a', 'example.com/a'],
  // www.
  ['https://www.example.com/a', 'example.com/a'],
  ['https://WWW.Example.com/a', 'example.com/a'],
  ['https://www2.example.com/a', 'www2.example.com/a'],
  ['https://blog.www.example.com/', 'blog.www.example.com'],
  ['https://www.com/', 'www.com'],
  // trailing slash
  ['https://example.com/', 'example.com'],
  ['https://example.com', 'example.com'],
  ['https://example.com/a/', 'example.com/a'],
  ['https://example.com/a//', 'example.com/a'],
  ['https://example.com/a/?x=1', 'example.com/a?x=1'],
  ['https://example.com/?x=1', 'example.com?x=1'],
  // fragment
  ['https://example.com/a#section', 'example.com/a'],
  ['https://example.com/#/route', 'example.com'],
  ['https://example.com/a?x=1#top', 'example.com/a?x=1'],
  // host case, trailing dot; path case kept
  ['https://EXAMPLE.COM/Path', 'example.com/Path'],
  ['https://example.com./a', 'example.com/a'],
  // tracking params
  ['https://example.com/a?utm_source=x&utm_medium=y&utm_campaign=z', 'example.com/a'],
  ['https://example.com/a?UTM_Source=x', 'example.com/a'],
  ['https://example.com/a?fbclid=abc', 'example.com/a'],
  ['https://example.com/a?gclid=abc&id=1', 'example.com/a?id=1'],
  ['https://example.com/a?ref=hn', 'example.com/a'],
  ['https://example.com/a?msclkid=1&mc_cid=2&mc_eid=3', 'example.com/a'],
  ['https://example.com/a?utm_source', 'example.com/a'],
  ['https://example.com/a?referrer=x', 'example.com/a?referrer=x'],
  ['https://example.com/a?preference=x', 'example.com/a?preference=x'],
  ['https://example.com/a?utm=x', 'example.com/a?utm=x'],
  ['https://example.com/a?utm%5Fsource=x', 'example.com/a'],
  // param sorting
  ['https://example.com/a?b=2&a=1', 'example.com/a?a=1&b=2'],
  ['https://example.com/a?c=3&a=1&b=2', 'example.com/a?a=1&b=2&c=3'],
  ['https://example.com/a?tag=2&tag=1&a=0', 'example.com/a?a=0&tag=2&tag=1'],
  ['https://example.com/a?b&a=1', 'example.com/a?a=1&b'],
  // empty query parts
  ['https://example.com/a?', 'example.com/a'],
  ['https://example.com/a?&&x=1&', 'example.com/a?x=1'],
  // meaningful params kept
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube.com/watch?v=dQw4w9WgXcQ'],
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=tw&t=42', 'youtube.com/watch?t=42&v=dQw4w9WgXcQ'],
  ['https://news.ycombinator.com/item?id=123', 'news.ycombinator.com/item?id=123'],
  ['https://example.com/search?q=a+b', 'example.com/search?q=a+b'],
  // IDNs
  ['https://münchen.de/', 'xn--mnchen-3ya.de'],
  ['https://xn--mnchen-3ya.de/', 'xn--mnchen-3ya.de'],
  ['https://www.MÜNCHEN.de/a', 'xn--mnchen-3ya.de/a'],
  // ports
  ['https://example.com:443/a', 'example.com/a'],
  ['http://example.com:80/a', 'example.com/a'],
  ['https://example.com:8443/a', 'example.com:8443/a'],
  ['http://localhost:3000/', 'localhost:3000'],
  // IP hosts
  ['http://127.0.0.1:8080/x', '127.0.0.1:8080/x'],
  ['http://[::1]/x', '[::1]/x'],
  // encoded characters
  ['https://example.com/caf%c3%a9', 'example.com/caf%C3%A9'],
  ['https://example.com/café', 'example.com/caf%C3%A9'],
  ['https://example.com/%7Euser', 'example.com/~user'],
  ['https://example.com/%41%2d%5F', 'example.com/A-_'],
  ['https://example.com/a%2fb', 'example.com/a%2Fb'],
  ['https://example.com/a b', 'example.com/a%20b'],
  ['https://example.com/a?q=%e2%9c%93', 'example.com/a?q=%E2%9C%93'],
  ['https://example.com/a?q=a%26b', 'example.com/a?q=a%26b'],
  // dot segments, user info, whitespace
  ['https://example.com/a/./b/../c', 'example.com/a/c'],
  ['https://user:pass@example.com/a', 'example.com/a'],
  ['  https://example.com/a \n', 'example.com/a'],
  // posts on X
  ['https://twitter.com/jack/status/20', 'x.com/i/status/20'],
  ['https://x.com/jack/status/20?s=20', 'x.com/i/status/20'],
  ['https://mobile.twitter.com/someone/status/20/photo/1', 'x.com/i/status/20'],
  ['http://www.twitter.com/jack/status/20/video/2/?t=abc&s=09#top', 'x.com/i/status/20'],
  ['https://www.x.com/i/status/20', 'x.com/i/status/20'],
  ['https://twitter.com/i/web/status/20', 'x.com/i/status/20'],
  // other pages of X, and look-alikes
  ['https://x.com/jack', 'x.com/jack'],
  ['https://twitter.com/jack', 'twitter.com/jack'],
  ['https://x.com/search?q=cats&src=typed_query', 'x.com/search?q=cats&src=typed_query'],
  ['https://x.com/jack/status/20/likes', 'x.com/jack/status/20/likes'],
  ['https://x.com/jack/status/abc', 'x.com/jack/status/abc'],
  ['https://example.com/jack/status/20', 'example.com/jack/status/20'],
  ['https://notx.com/jack/status/20', 'notx.com/jack/status/20'],
  ['https://x.com:8443/jack/status/20', 'x.com:8443/jack/status/20'],
];

const expectedFailures: [rawUrl: string, expectedReason: NormalizeUrlFailure][] = [
  ['javascript:alert(1)', 'unsupported_scheme'],
  ['file:///etc/passwd', 'unsupported_scheme'],
  ['ftp://example.com/a', 'unsupported_scheme'],
  ['chrome://settings', 'unsupported_scheme'],
  ['data:text/html,hi', 'unsupported_scheme'],
  ['mailto:a@example.com', 'unsupported_scheme'],
  ['', 'invalid'],
  ['not a url', 'invalid'],
  ['example.com/a', 'invalid'],
  ['https://', 'invalid'],
  ['http://exa mple.com/', 'invalid'],
];

describe('normalizeUrl', () => {
  for (const [rawUrl, expectedKey] of expectedKeys) {
    test(`${JSON.stringify(rawUrl)} → ${expectedKey}`, () => {
      assert.deepEqual(normalizeUrl(rawUrl), { ok: true, key: expectedKey });
    });
  }

  for (const [rawUrl, expectedReason] of expectedFailures) {
    test(`${JSON.stringify(rawUrl)} → ${expectedReason}`, () => {
      assert.deepEqual(normalizeUrl(rawUrl), { ok: false, reason: expectedReason });
    });
  }

  test('is idempotent when the key is given back with a scheme', () => {
    for (const [, expectedKey] of expectedKeys) {
      assert.deepEqual(normalizeUrl(`https://${expectedKey}`), { ok: true, key: expectedKey });
    }
  });

  test('strips every listed tracking param', () => {
    for (const trackingPattern of TRACKING_PARAMS) {
      const paramName = trackingPattern.replace('*', 'anything');

      assert.deepEqual(normalizeUrl(`https://example.com/?${paramName}=1&id=2`), { ok: true, key: 'example.com?id=2' });
    }
  });
});
