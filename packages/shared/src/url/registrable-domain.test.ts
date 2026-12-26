import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { registrableDomain } from './registrable-domain.ts';

const domainCases: [rawUrl: string, expectedDomain: string | null][] = [
  ['https://example.com/a', 'example.com'],
  ['https://www.example.com/', 'example.com'],
  ['https://a.b.example.com/', 'example.com'],
  ['https://a.b.example.co.uk/', 'example.co.uk'],
  ['https://example.co.uk./', 'example.co.uk'],
  ['https://EXAMPLE.COM/', 'example.com'],
  ['http://example.com:8080/', 'example.com'],
  ['https://alice.github.io/blog', 'alice.github.io'],
  ['https://münchen.de/', 'xn--mnchen-3ya.de'],
  ['http://localhost:3000/', 'localhost'],
  ['http://127.0.0.1/', '127.0.0.1'],
  ['http://[::1]/', '[::1]'],
  ['javascript:alert(1)', null],
  ['file:///etc/passwd', null],
  ['not a url', null],
];

describe('registrableDomain', () => {
  for (const [rawUrl, expectedDomain] of domainCases) {
    test(`${JSON.stringify(rawUrl)} → ${expectedDomain}`, () => {
      assert.equal(registrableDomain(rawUrl), expectedDomain);
    });
  }
});
