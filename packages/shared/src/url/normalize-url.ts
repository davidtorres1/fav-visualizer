/**
 * Query params that only track where a click came from. Matched against the
 * lowercased param name; a trailing `*` matches any name with that prefix.
 */
export const TRACKING_PARAMS: readonly string[] = [
  'utm_*',
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'twclid',
  'ttclid',
  'li_fat_id',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'ref',
  'ref_src',
  'ref_url',
];

const exactTrackingParams = new Set(TRACKING_PARAMS.filter((trackingParam) => !trackingParam.endsWith('*')));
const trackingParamPrefixes = TRACKING_PARAMS.filter((trackingParam) => trackingParam.endsWith('*')).map(
  (trackingParam) => trackingParam.slice(0, -1),
);

const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.twitter.com', 'mobile.x.com']);

/** A post under any handle, or one of its photos or videos. `/i/web/status/…` is what X's own embeds link to. */
const X_POST_PATH = /^\/(?:i\/web|\w+)\/status\/(\d+)(?:\/(?:photo|video)\/\d+)?$/i;

export type NormalizeUrlFailure = 'invalid' | 'unsupported_scheme';

export type NormalizeUrlResult = { ok: true; key: string } | { ok: false; reason: NormalizeUrlFailure };

/**
 * The de-duplication key for a bookmark URL (spec "URL normalization": moderate).
 * The key is `host[:port]path[?query]`, with no scheme, so http and https match.
 *
 * - host lowercased, IDNs in punycode, trailing dot and a leading `www.` dropped;
 * - user info, default port, `#fragment` and trailing slashes dropped;
 * - percent-escapes uppercased, and escaped unreserved characters decoded;
 * - tracking params (`TRACKING_PARAMS`) and empty params dropped, the rest sorted
 *   by name. Repeated names keep their relative order;
 * - every URL of a post on X becomes `x.com/i/status/<id>`.
 */
export function normalizeUrl(rawUrl: string): NormalizeUrlResult {
  const parsedUrl = URL.parse(rawUrl.trim());

  if (!parsedUrl) {
    return { ok: false, reason: 'invalid' };
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { ok: false, reason: 'unsupported_scheme' };
  }

  let normalizedHost = parsedUrl.hostname.replace(/\.$/, '');

  if (normalizedHost.startsWith('www.') && normalizedHost.indexOf('.', 4) !== -1) {
    normalizedHost = normalizedHost.slice(4);
  }

  if (parsedUrl.port) {
    normalizedHost += `:${parsedUrl.port}`;
  }

  const normalizedPath = normalizeEscapes(parsedUrl.pathname).replace(/\/+$/, '');

  const xPostId = X_HOSTS.has(normalizedHost) ? X_POST_PATH.exec(normalizedPath)?.[1] : undefined;

  if (xPostId !== undefined) {
    return { ok: true, key: `x.com/i/status/${xPostId}` };
  }

  const normalizedQuery = normalizeQuery(parsedUrl.search.slice(1));

  return { ok: true, key: normalizedHost + normalizedPath + (normalizedQuery ? `?${normalizedQuery}` : '') };
}

function normalizeQuery(rawQuery: string): string {
  const keptParams = rawQuery
    .split('&')
    .filter((rawPair) => rawPair !== '')
    .map((rawPair) => {
      const normalizedPair = normalizeEscapes(rawPair);

      const equalsIndex = normalizedPair.indexOf('=');

      return {
        paramName: equalsIndex === -1 ? normalizedPair : normalizedPair.slice(0, equalsIndex),
        normalizedPair,
      };
    })
    .filter(({ paramName }) => !isTrackingParam(paramName));

  // Array.prototype.sort is stable, so repeated names keep their order.
  keptParams.sort((leftParam, rightParam) =>
    leftParam.paramName < rightParam.paramName ? -1 : leftParam.paramName > rightParam.paramName ? 1 : 0,
  );

  return keptParams.map((keptParam) => keptParam.normalizedPair).join('&');
}

function isTrackingParam(paramName: string): boolean {
  const lowercaseName = safeDecode(paramName).toLowerCase();

  return (
    exactTrackingParams.has(lowercaseName) ||
    trackingParamPrefixes.some((trackingPrefix) => lowercaseName.startsWith(trackingPrefix))
  );
}

// RFC 3986 §6.2.2: escape hex is case-insensitive, and escaped unreserved
// characters (ALPHA / DIGIT / - . _ ~) mean the same as the characters.
function normalizeEscapes(escapedText: string): string {
  return escapedText.replace(/%([0-9a-fA-F]{2})/g, (_fullMatch, hexDigits: string) => {
    const decodedChar = String.fromCharCode(parseInt(hexDigits, 16));

    return /[A-Za-z0-9\-._~]/.test(decodedChar) ? decodedChar : `%${hexDigits.toUpperCase()}`;
  });
}

function safeDecode(encodedText: string): string {
  try {
    return decodeURIComponent(encodedText.replace(/\+/g, ' '));
  } catch {
    return encodedText;
  }
}
