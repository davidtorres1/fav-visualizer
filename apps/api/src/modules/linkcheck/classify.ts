import { registrableDomain } from '@fav/shared';
import type { FetchErrorKind, FetchResult } from '../../lib/http-fetcher.ts';
import { isParkingSite, looksParked } from './parked-domains.ts';

export type LinkOutcome =
  | 'ok'
  | 'http_error'
  | 'dns_error'
  | 'connection_error'
  | 'timeout'
  | 'offsite_redirect'
  | 'homepage_redirect'
  | 'parked';

const ERROR_OUTCOMES: Record<FetchErrorKind, LinkOutcome> = {
  dns: 'dns_error',
  timeout: 'timeout',
  connection: 'connection_error',
  tls: 'connection_error',
  too_many_redirects: 'connection_error',
  invalid_url: 'connection_error',
  // Something in the user's own network, which can't be judged from here.
  blocked_address: 'ok',
};

/** Names that only exist inside a network, besides those without a dot. */
const PRIVATE_NAME = /\.(?:local|localhost|lan|home|internal|intranet|corp|home\.arpa)$/;

/** `/index.html` and such are the homepage as well. */
const HOMEPAGE_PATH = /^\/(?:(?:index|default|home)(?:\.\w{1,5})?\/?)?$/i;

/** Says where a visitor came from or what language they read, not which page they want. */
const IGNORED_PARAMETER = /^(?:utm_\w+|fbclid|gclid|ref|lang|hl|locale)$/i;

/** `/en/`, `/pt-br` */
const LANGUAGE_PATH = /^\/[a-z]{2}(?:[-_][a-z]{2})?\/?$/i;

/** `login.example.com`, `/signin?next=…`: the page is there, for whoever may see it. */
const LOGIN_URL = /^https?:\/\/(?:[^/?#]*\.)?(?:login|signin|sso|auth|accounts?|consent)\.[^/?#]+|^[^?#]*\/(?:login|log-in|signin|sign-in|sso|auth|consent)(?:[/.?#]|$)/i;

/** What a check of `originalUrl` says about the link (TD §3 "linkcheck"). */
export function classify(originalUrl: string, fetchResult: FetchResult): LinkOutcome {
  if (fetchResult.outcome === 'error') {
    return fetchResult.errorKind === 'dns' && isPrivateName(new URL(originalUrl).hostname)
      ? 'ok'
      : ERROR_OUTCOMES[fetchResult.errorKind];
  }

  const { finalUrl, status, body } = fetchResult;

  const [originalSite, finalSite] = [registrableDomain(originalUrl), registrableDomain(finalUrl)];

  const isOffsite = finalSite !== originalSite;

  if (isOffsite && isParkingSite(finalSite)) {
    return 'parked';
  }

  if (status === 404 || status === 410 || (status >= 500 && status !== 999)) {
    return 'http_error';
  }

  // Other errors, such as 403 and 429, are for programs like this one: a person may well see the page.
  if (LOGIN_URL.test(finalUrl)) {
    return 'ok';
  }

  if (looksParked(body.toString('latin1'))) {
    return 'parked';
  }

  if (isOffsite) {
    return 'offsite_redirect';
  }

  const wasHomepage = isHomepage(originalUrl) || LANGUAGE_PATH.test(new URL(originalUrl).pathname);

  return isHomepage(finalUrl) && !wasHomepage ? 'homepage_redirect' : 'ok';
}

function isPrivateName(hostname: string): boolean {
  return !hostname.includes('.') || PRIVATE_NAME.test(hostname);
}

function isHomepage(pageUrl: string): boolean {
  const { pathname, searchParams } = new URL(pageUrl);

  // `/?p=123` is a page too.
  return HOMEPAGE_PATH.test(pathname) && [...searchParams.keys()].every((key) => IGNORED_PARAMETER.test(key));
}
