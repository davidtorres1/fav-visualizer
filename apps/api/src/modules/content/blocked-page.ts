import type { PageDocument } from './page-text.ts';

/** With more text than this, a page has something of its own to say. */
const MAX_BLOCKED_TEXT_LENGTH = 1_500;

/** In the scripts of pages that check for bots: Cloudflare, DataDome, PerimeterX, Imperva, AWS, Akamai. */
const BOT_CHECK_SCRIPT = /_cf_chl_opt|captcha-delivery\.com|_pxCaptcha|\/captcha\/captcha\.js|_Incapsula_Resource|gokuProps|sec-if-cpt/;

/** The whole title, or all of it but the name of the site. */
const BOT_CHECK_TITLE =
  /^(?:just a moment|un momento|attention required|access denied|acceso denegado|pardon our interruption|robot check|are you a robot|(?:vercel )?security check(?:point)?|verifying (?:that )?you are human|verify you are human|human verification|checking your browser(?: before accessing.{0,100})?|ddos-guard|please wait\b.{0,60}verif.{0,60})[\s.…!?]*(?:[|:–-].{0,80})?$/i;

const LOGIN_TITLE = /^(log ?in|sign ?in|log on|iniciar sesi[oó]n|inicia sesi[oó]n|acceder|ingresar|anmelden|einloggen|connexion|se connecter|entrar|accedi)(?!\p{L})/iu;

const LOGIN_PATH = /\/((wp-)?log[-_]?in|sign[-_]?in|sso|authwall|checkpoint)([/.]|$)/i;

const LOGIN_HOST = /^(login|signin|sso|accounts?|auth)\./i;

export interface PageToCheck {
  pageDocument: PageDocument;
  pageText: string;
  title: string | null;
  finalUrl: string;
}

/**
 * A guess: `whole-page` when a login or a check for bots came instead of the
 * page, `part` for a paywall, which still shows a title and the beginning.
 */
export function findBlockade(pageToCheck: PageToCheck): 'whole-page' | 'part' | null {
  if (pageToCheck.pageText.length <= MAX_BLOCKED_TEXT_LENGTH && (isBotCheck(pageToCheck) || isLogin(pageToCheck))) {
    return 'whole-page';
  }

  return hasPaywall(pageToCheck.pageDocument) ? 'part' : null;
}

function isBotCheck({ pageDocument, title }: PageToCheck): boolean {
  // Only a real page tells others how to show it.
  if (pageDocument.querySelector('meta[property="og:image"], meta[property="og:description"]')) {
    return false;
  }

  if (title !== null && BOT_CHECK_TITLE.test(title)) {
    return true;
  }

  return [...pageDocument.querySelectorAll('script, iframe')].some(
    (scriptElement) =>
      BOT_CHECK_SCRIPT.test(scriptElement.getAttribute('src') ?? '') || BOT_CHECK_SCRIPT.test(scriptElement.textContent ?? ''),
  );
}

function isLogin({ pageDocument, title, finalUrl }: PageToCheck): boolean {
  const { hostname, pathname } = new URL(finalUrl);

  const isLoginAddress = LOGIN_HOST.test(hostname) || LOGIN_PATH.test(pathname);

  const inputTypes = [...pageDocument.querySelectorAll('input')].map((inputElement) =>
    inputElement.getAttribute('type')?.trim().toLowerCase(),
  );

  if (inputTypes.includes('password')) {
    return isLoginAddress || (title !== null && LOGIN_TITLE.test(title));
  }

  // Some ask for the password on the next page.
  return (
    isLoginAddress &&
    (inputTypes.includes('email') || pageDocument.querySelector('input[autocomplete~="username"]') !== null)
  );
}

/** What publishers tell search engines about their paid articles. */
function hasPaywall(pageDocument: PageDocument): boolean {
  const contentTier = pageDocument.querySelector('meta[property="article:content_tier"]')?.getAttribute('content');

  if (contentTier?.trim().toLowerCase() === 'locked') {
    return true;
  }

  return [...pageDocument.querySelectorAll('script[type="application/ld+json"]')].some((dataElement) =>
    /"isAccessibleForFree"\s*:\s*"?false/i.test(dataElement.textContent ?? ''),
  );
}
