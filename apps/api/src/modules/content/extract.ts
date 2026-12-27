import { createHash } from 'node:crypto';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { cleanText } from '../../lib/clean-text.ts';
import { findBlockade } from './blocked-page.ts';
import { flattenHtml } from './flatten-html.ts';
import { cutText, isLargerThan, readText, type PageDocument, type PageNode } from './page-text.ts';

export const MAX_EXCERPT_LENGTH = 8_000;

const MAX_TITLE_LENGTH = 1_000;

const MAX_DESCRIPTION_LENGTH = 2_000;

const MAX_URL_LENGTH = 4_096;

/** An article found with less text than this is probably only a part, such as a cookie notice. */
const MIN_ARTICLE_LENGTH = 200;

/** Readability needs minutes for a page that is nested much deeper. */
const READABILITY_LIMITS = { maxElements: 30_000, maxDepth: 200 };

/** Parsing takes time by the depth of each tag, and no page needs as much. */
const MAX_PARSED_DEPTH = 2_000;

export interface ExtractedPage {
  title: string | null;
  description: string | null;
  siteName: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  /** The readable text, on one line. */
  excerpt: string | null;
  /** sha256 of the excerpt. */
  contentHash: Buffer | null;
  /** A login, a paywall or a check for bots came instead of the page, or of a part of it. */
  blocked: boolean;
}

// Its own types need those of the DOM.
const parseDocument = parseHTML as unknown as (html: string) => { document: PageDocument };

export const NO_CONTENT: ExtractedPage = {
  title: null,
  description: null,
  siteName: null,
  faviconUrl: null,
  imageUrl: null,
  excerpt: null,
  contentHash: null,
  blocked: false,
};

/** Reads what `page_content` stores out of a page (TD §3 "content"). Never throws. */
export function extract(html: string, finalUrl: string): ExtractedPage {
  try {
    return extractParts(html, finalUrl);
  } catch {
    // The parser can't cope with some absurd pages, such as one with 100,000 class names.
    return NO_CONTENT;
  }
}

function extractParts(html: string, finalUrl: string): ExtractedPage {
  const pageDocument = parsePage(html);

  lowerAttributeNames(pageDocument);

  if (!pageDocument.documentElement) {
    return NO_CONTENT;
  }

  const pageText =
    readText(pageDocument.documentElement, { maxLength: MAX_EXCERPT_LENGTH }) ||
    readText(pageDocument.documentElement, { maxLength: MAX_EXCERPT_LENGTH, withSiteElements: true });

  const metaTags = readMetaTags(pageDocument);

  const title = cutToNull(
    findTitle(pageDocument) ?? metaTags.get('og:title') ?? metaTags.get('twitter:title'),
    MAX_TITLE_LENGTH,
  );

  const blockade = findBlockade({ pageDocument, pageText, title, finalUrl });

  // Everything there is about the check or the login, not about the page.
  if (blockade === 'whole-page') {
    return { ...NO_CONTENT, blocked: true };
  }

  const baseUrl = resolveUrl(pageDocument.querySelector('base[href]')?.getAttribute('href'), finalUrl) ?? finalUrl;

  const faviconUrl = resolveUrl(findIconHref(pageDocument), baseUrl) ?? resolveUrl('/favicon.ico', finalUrl);

  const imageUrl = resolveUrl(
    metaTags.get('og:image') ?? metaTags.get('og:image:url') ?? metaTags.get('twitter:image') ?? metaTags.get('twitter:image:src'),
    baseUrl,
  );

  // Last: this takes the document apart.
  const articleText = readArticle(pageDocument);

  const excerpt = cutToExcerpt(articleText.length < MIN_ARTICLE_LENGTH ? pageText : articleText);

  return {
    title,
    description: cutToNull(
      metaTags.get('description') ?? metaTags.get('og:description') ?? metaTags.get('twitter:description'),
      MAX_DESCRIPTION_LENGTH,
    ),
    siteName: cutToNull(metaTags.get('og:site_name') ?? metaTags.get('application-name'), MAX_TITLE_LENGTH),
    faviconUrl,
    imageUrl,
    excerpt,
    contentHash: hashExcerpt(excerpt),
    blocked: blockade === 'part',
  };
}

/** Null without any text. */
export function cutToExcerpt(text: string): string | null {
  return cutToNull(text, MAX_EXCERPT_LENGTH);
}

export function hashExcerpt(excerpt: string | null): Buffer | null {
  return excerpt === null ? null : createHash('sha256').update(excerpt).digest();
}

function parsePage(html: string): PageDocument {
  const parsableHtml = flattenHtml(html, MAX_PARSED_DEPTH);

  const { document: pageDocument } = parseDocument(parsableHtml);

  // The parser doesn't add a missing <html>, as browsers do.
  return pageDocument.documentElement?.nodeName.toUpperCase() === 'HTML'
    ? pageDocument
    : parseDocument(`<html><body>${parsableHtml}</body></html>`).document;
}

/** `<META NAME="description">`: the parser keeps the capitals, and wouldn't find these. */
function lowerAttributeNames(pageDocument: PageDocument) {
  for (const readElement of pageDocument.querySelectorAll('meta, link, base, input')) {
    for (const { name, value } of [...readElement.attributes]) {
      if (name !== name.toLowerCase()) {
        readElement.setAttribute(name.toLowerCase(), value);
      }
    }
  }
}

/** By name, in lower case. The first one with something in it counts. */
function readMetaTags(pageDocument: PageDocument): Map<string, string> {
  const metaTags = new Map<string, string>();

  for (const metaElement of pageDocument.querySelectorAll('meta[content]')) {
    const tagName = (metaElement.getAttribute('property') ?? metaElement.getAttribute('name'))?.trim().toLowerCase();

    const tagContent = metaElement.getAttribute('content')?.trim();

    if (tagName && tagContent && !metaTags.has(tagName)) {
      metaTags.set(tagName, tagContent);
    }
  }

  return metaTags;
}

function findTitle(pageDocument: PageDocument): string | undefined {
  // An <svg> can have a <title> too. Anywhere else counts: the tags around it may be left out.
  const titleElement = [...pageDocument.querySelectorAll('title')].find((foundTitle) => !foundTitle.closest('svg'));

  return titleElement?.textContent?.trim() || undefined;
}

function findIconHref(pageDocument: PageDocument): string | null {
  const linkElements = [...pageDocument.querySelectorAll('link[rel][href]')].map((linkElement) => ({
    href: linkElement.getAttribute('href'),
    relations: linkElement.getAttribute('rel')!.toLowerCase().split(/\s+/),
  }));

  const iconLink =
    linkElements.find(({ relations }) => relations.includes('icon')) ??
    linkElements.find(({ relations }) => relations.includes('apple-touch-icon'));

  return iconLink?.href ?? null;
}

/** Null unless it's a web address: an icon can also be a whole picture in a `data:` URL. */
function resolveUrl(url: string | null | undefined, baseUrl: string): string | null {
  const resolvedUrl = url?.trim() ? URL.parse(url.trim(), baseUrl) : null;

  if (!resolvedUrl || !['http:', 'https:'].includes(resolvedUrl.protocol)) {
    return null;
  }

  return resolvedUrl.href.length <= MAX_URL_LENGTH ? resolvedUrl.href : null;
}

/** The text of the page's main content, or an empty one. */
function readArticle(pageDocument: PageDocument): string {
  if (isLargerThan(pageDocument.documentElement!, READABILITY_LIMITS)) {
    return '';
  }

  try {
    const foundArticle = new Readability<PageNode>(pageDocument, { serializer: (articleNode: PageNode) => articleNode }).parse();

    return foundArticle?.content
      ? readText(foundArticle.content, { maxLength: MAX_EXCERPT_LENGTH, withSiteElements: true })
      : '';
  } catch {
    // Odd markup. The text of the whole page is still good.
    return '';
  }
}

function cutToNull(text: string | null | undefined, maxLength: number): string | null {
  return cutText(cleanText(text ?? ''), maxLength) || null;
}
