import { expect, test } from 'vitest';
import { completeUrl } from './complete-url.ts';

test.each([
  ['https://a.example/page', 'https://a.example/page'],
  ['  http://a.example  ', 'http://a.example'],
  ['a.example', 'https://a.example'],
  ['www.a.example/page?q=x y', null],
  ['a.example:8080/page#part', 'https://a.example:8080/page#part'],
  ['münchen.example/straße', 'https://münchen.example/straße'],
  ['a.example?next=me@b.example', 'https://a.example?next=me@b.example'],
  ['https://exa mple.com', null],
  ['https://a.example/one https://b.example/two', null],
  ['https://a.example/long-\n  path', null],
  ['javascript:alert(1)', null],
  ['mailto:me@a.example', null],
  ['me@a.example', null],
  ['just words', null],
  ['word', null],
  ['', null],
])('%j becomes %j', (typedUrl, expectedUrl) => {
  expect(completeUrl(typedUrl)).toBe(expectedUrl);
});
