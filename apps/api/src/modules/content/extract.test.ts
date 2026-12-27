import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { extract } from './extract.ts';

const PAGE_URL = 'https://site.example/blog/post?id=1';

const readFixture = (fileName: string) =>
  readFile(new URL(`../../../test/fixtures/pages/${fileName}`, import.meta.url), 'utf8');

const pageWith = (headHtml: string, bodyHtml = '') =>
  `<!doctype html><html><head>${headHtml}</head><body>${bodyHtml}</body></html>`;

test('an article: its own text without what is around it, words of different blocks apart', async () => {
  const { excerpt, contentHash, ...pageDetails } = extract(await readFixture('article.html'), PAGE_URL);

  assert.deepEqual(pageDetails, {
    title: 'How to bake sourdough & keep a starter',
    description: 'A slow bread, step by step.',
    siteName: 'The Bread Journal',
    faviconUrl: 'https://cdn.bread.example/icon.png',
    imageUrl: 'https://site.example/images/loaf.jpg',
    blocked: false,
  });

  assert.match(excerpt!, /Sourdough needs time more than it needs work/);
  assert.match(excerpt!, /itself\. The starter Feed it every day\./);
  assert.match(excerpt!, /Flour Water/);
  assert.doesNotMatch(excerpt!, /Navigation|Copyright|secret-script-word|\s\s/);
  assert.deepEqual(contentHash, createHash('sha256').update(excerpt!).digest());
});

test('a page with only OG and Twitter tags', async () => {
  assert.deepEqual(extract(await readFixture('og-only.html'), 'https://video.example/watch/1'), {
    title: 'A video about lighthouses',
    description: 'Twelve lighthouses in one day.',
    siteName: 'Video Place',
    faviconUrl: 'https://video.example/favicon.ico',
    imageUrl: 'https://img.video.example/lighthouse.jpg?size=large&v=2',
    excerpt: null,
    contentHash: null,
    blocked: false,
  });
});

describe('a blocked page', () => {
  const nothingFound = {
    title: null,
    description: null,
    siteName: null,
    faviconUrl: null,
    imageUrl: null,
    excerpt: null,
    contentHash: null,
    blocked: true,
  };

  test('a Cloudflare challenge says nothing about the page', async () => {
    assert.deepEqual(extract(await readFixture('cloudflare-challenge.html'), PAGE_URL), nothingFound);
  });

  test('other checks for bots, by title or by script', () => {
    const blockedPages = [
      pageWith('<title>Attention Required! | Cloudflare</title>'),
      pageWith('<title>Access Denied</title>', '<h1>Access Denied</h1>Reference #18.2f'),
      pageWith('<title>shop.example</title>', '<script src="https://ct.captcha-delivery.com/c.js"></script>'),
      pageWith('', '<script>window._pxCaptcha = true</script>'),
    ];

    for (const blockedPage of blockedPages) {
      assert.deepEqual(extract(blockedPage, PAGE_URL), nothingFound, blockedPage);
    }
  });

  test('a login where the address or the title says so, but not a form on a page of its own', async () => {
    const loginPage = await readFixture('login.html');

    for (const loginUrl of [
      'https://chat.example/login?next=/room/1',
      'https://chat.example/users/sign_in',
      'https://accounts.example/v3/start',
    ]) {
      assert.deepEqual(extract(loginPage, loginUrl), nothingFound, loginUrl);
    }

    assert.equal(extract(loginPage, 'https://chat.example/').title, 'Work Chat');
    assert.equal(extract(loginPage.replace('<title>', '<title>Log in to '), 'https://chat.example/').blocked, true);

    // Only asks for the email at first.
    assert.equal(
      extract(pageWith('<title>Hello</title>', '<input type="email">'), 'https://accounts.example/x').blocked,
      true,
    );
  });

  test('a paywall keeps what it does show', async () => {
    const paywalledPage = extract(await readFixture('paywall.html'), PAGE_URL);

    assert.equal(paywalledPage.blocked, true);
    assert.equal(paywalledPage.title, 'The price of tulips');
    assert.match(paywalledPage.excerpt!, /one bulb cost as much as a house/);
  });

  test('an article about any of these is not one of them', () => {
    const longText = '<p>Many words about how a site finds out that a visitor is a robot, or not.</p>'.repeat(40);

    const articlePages = [
      pageWith('<title>Access denied: a history of doors</title>', longText),
      pageWith('<title>Turnstile</title>', `${longText}<script>const sample = "_cf_chl_opt"</script>`),
      pageWith('<title>Sign in with a password</title>', `${longText}<input type="password">`),
      // Cloudflare adds this one to ordinary pages.
      pageWith('<title>Short</title>', 'Hi<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>'),
      pageWith('<title>Signs in Rome</title>', 'Old ones.'),
      pageWith('<title>Free</title><script type="application/ld+json">{"isAccessibleForFree": true}</script>', 'Hi'),
    ];

    for (const articlePage of articlePages) {
      assert.equal(extract(articlePage, 'https://site.example/blog/login-design').blocked, false, articlePage.slice(0, 90));
    }
  });
});

test('relative addresses follow <base> and the final address; others than web addresses are left out', () => {
  const readIcon = (headHtml: string) => extract(pageWith(headHtml), PAGE_URL).faviconUrl;

  assert.equal(readIcon('<link rel="icon" href="icon.svg">'), 'https://site.example/blog/icon.svg');
  assert.equal(readIcon('<link rel="ICON" href="//cdn.example/i.png">'), 'https://cdn.example/i.png');
  assert.equal(readIcon('<base href="/assets/"><link rel="icon" href="icon.svg">'), 'https://site.example/assets/icon.svg');
  assert.equal(
    readIcon('<link rel="mask-icon" href="mask.svg"><link rel="apple-touch-icon" href="/touch.png">'),
    'https://site.example/touch.png',
  );

  for (const badHref of ['data:image/png;base64,AAAA', 'javascript:alert(1)', '', `/${'a'.repeat(5_000)}`]) {
    assert.equal(readIcon(`<link rel="icon" href="${badHref}">`), 'https://site.example/favicon.ico');
  }

  assert.equal(extract(pageWith('<meta property="og:image" content="data:,x">'), PAGE_URL).imageUrl, null);
});

test('the title is not that of an icon, and an empty one does not count', () => {
  const bodyWithIcon = '<svg><title>Menu</title></svg>';

  assert.equal(extract(pageWith('<title>Page</title>', bodyWithIcon), PAGE_URL).title, 'Page');
  assert.equal(extract(pageWith('', bodyWithIcon), PAGE_URL).title, null);
  assert.equal(
    extract(pageWith('<title> </title><meta name="og:title" content=" "><meta name="twitter:title" content="X">'), PAGE_URL)
      .title,
    'X',
  );
});

test('a huge page: the excerpt is cut, and never in the middle of an emoji', () => {
  const hugeText = `<article>${'<p>a🦊🦊🦊, and more words to make this a paragraph of an article.</p>'.repeat(20_000)}</article>`;

  const { excerpt, title } = extract(pageWith(`<title>${'🦊'.repeat(5_000)}</title>`, hugeText), PAGE_URL);

  assert.ok(excerpt!.length <= 8_000 && excerpt!.length > 7_990);
  assert.ok(excerpt!.isWellFormed());
  assert.equal(title, '🦊'.repeat(500));
  assert.equal(extract(pageWith('', `${'x'.repeat(7_999)}🦊`), PAGE_URL).excerpt, 'x'.repeat(7_999));
});

test('odd pages give what they have, in a reasonable time', () => {
  const startTime = performance.now();

  assert.equal(extract('', PAGE_URL).title, null);
  assert.equal(extract('Only text', PAGE_URL).excerpt, 'Only text');
  assert.equal(extract('<title>No html tag</title><p>One<p>Two', PAGE_URL).title, 'No html tag');
  assert.equal(extract('<title>No html tag</title><p>One<p>Two', PAGE_URL).excerpt, 'One Two');
  assert.equal(extract('<!-- only a comment', PAGE_URL).excerpt, null);
  assert.equal(extract('a\u0000b \uD83D', PAGE_URL).excerpt?.includes('\u0000'), false);

  // Readability would take minutes for the first one.
  assert.equal(extract(`${'<div>'.repeat(20_000)}Deep down`, PAGE_URL).excerpt, 'Deep down');
  assert.equal(extract('<i>a</i> '.repeat(100_000), PAGE_URL).excerpt!.length, 7_999);

  assert.ok(performance.now() - startTime < 15_000);
});

test('finds the title when tags are left out, and never the one of a drawing', () => {
  const untaggedPages = [
    '<!DOCTYPE html><html lang=en><meta charset=utf-8><title>My blog</title><p>Hello',
    '<!DOCTYPE html><title>My blog</title><p>Hello<script>const sample = "<html>"</script>',
    '<!-- <html> --><title>My blog</title>Hello',
    '<html><body><svg><title>Menu</title></svg><title>My blog</title>Hello',
  ];

  for (const untaggedPage of untaggedPages) {
    const { title, excerpt } = extract(untaggedPage, PAGE_URL);

    assert.deepEqual({ title, excerpt }, { title: 'My blog', excerpt: 'Hello' }, untaggedPage);
  }
});

test('short pages that only sound like a check or a login are not blocked', () => {
  const ownTags = '<meta property="og:image" content="/i.png"><meta property="og:description" content="Calm">';

  const ordinaryPages: [html: string, url: string][] = [
    [pageWith(`<title>Un momento de paz - YouTube</title>${ownTags}`), PAGE_URL],
    [pageWith('<title>Just a Moment (Official Video) - YouTube</title>'), PAGE_URL],
    [pageWith('<title>Are you a robot? Turing test explained - YouTube</title>' + ownTags), PAGE_URL],
    [pageWith('<title>Security Checklist for Postgres</title>'), PAGE_URL],
    [pageWith('<title>SSO</title>', '<input type="email">'), 'https://site.example/posts/sso-explained'],
    [pageWith('<title>CRIU</title>', '<input type="email">'), 'https://site.example/blog/checkpoint-restore'],
  ];

  for (const [ordinaryPage, pageUrl] of ordinaryPages) {
    assert.equal(extract(ordinaryPage, pageUrl).blocked, false, ordinaryPage);
  }

  assert.equal(extract(pageWith('<title>Access denied | shop.example</title>'), PAGE_URL).blocked, true);
  assert.equal(extract(pageWith('<title>Anmelden</title>', '<INPUT TYPE="PASSWORD">'), PAGE_URL).blocked, true);
});

test('capitals in tags and attributes make no difference', () => {
  const { description, faviconUrl } = extract(
    '<HTML><HEAD><META NAME="Description" CONTENT="Since 1998"><LINK REL="ICON" HREF="/old.gif"></HEAD></HTML>',
    PAGE_URL,
  );

  assert.deepEqual({ description, faviconUrl }, { description: 'Since 1998', faviconUrl: 'https://site.example/old.gif' });
});

test('text that is only in the header of the page counts too', () => {
  assert.equal(extract(pageWith('', '<header>Hello there</header>'), PAGE_URL).excerpt, 'Hello there');
});

test('absurd pages are done in a moment, with what there is', () => {
  const absurdPages = [
    `<title>Deep</title>Start ${'<div>'.repeat(200_000)}`,
    `<title>Deep</title>Start ${'<b>'.repeat(400_000)}`,
    `<title>Deep</title>Start ${'<'.repeat(2_000_000)}`,
    `<title>Deep</title>Start <p class="${'a '.repeat(200_000)}">`,
  ];

  for (const absurdPage of absurdPages) {
    const startedAt = performance.now();

    extract(absurdPage, PAGE_URL);

    assert.ok(performance.now() - startedAt < 20_000, absurdPage.slice(0, 40));
  }

  assert.equal(extract(absurdPages[0]!, PAGE_URL).title, 'Deep');

  // Lists and tables often leave out what closes their parts.
  const longList = `<ul>${'<li>One <b>more</b><br>'.repeat(5_000)}</ul>`;

  assert.ok(extract(pageWith('<title>List</title>', longList), PAGE_URL).excerpt!.length > 7_900);
});
