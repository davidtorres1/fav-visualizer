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

const exactTracking = new Set(TRACKING_PARAMS.filter((p) => !p.endsWith('*')));
const prefixTracking = TRACKING_PARAMS.filter((p) => p.endsWith('*')).map((p) => p.slice(0, -1));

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
 *   by name. Repeated names keep their relative order.
 */
export function normalizeUrl(input: string): NormalizeUrlResult {
  const url = URL.parse(input.trim());

  if (!url) return { ok: false, reason: 'invalid' };

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'unsupported_scheme' };
  }

  let host = url.hostname.replace(/\.$/, '');

  if (host.startsWith('www.') && host.indexOf('.', 4) !== -1) host = host.slice(4);

  if (url.port) host += `:${url.port}`;

  const path = normalizeEscapes(url.pathname).replace(/\/+$/, '');
  const query = normalizeQuery(url.search.slice(1));

  return { ok: true, key: host + path + (query ? `?${query}` : '') };
}

function normalizeQuery(search: string): string {
  const params = search
    .split('&')
    .filter((pair) => pair !== '')
    .map((pair) => {
      const normalized = normalizeEscapes(pair);

      const eq = normalized.indexOf('=');

      return { name: eq === -1 ? normalized : normalized.slice(0, eq), pair: normalized };
    })
    .filter(({ name }) => !isTrackingParam(name));

  // Array.prototype.sort is stable, so repeated names keep their order.
  params.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return params.map((p) => p.pair).join('&');
}

function isTrackingParam(name: string): boolean {
  const lower = safeDecode(name).toLowerCase();

  return exactTracking.has(lower) || prefixTracking.some((prefix) => lower.startsWith(prefix));
}

// RFC 3986 §6.2.2: escape hex is case-insensitive, and escaped unreserved
// characters (ALPHA / DIGIT / - . _ ~) mean the same as the characters.
function normalizeEscapes(s: string): string {
  return s.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => {
    const char = String.fromCharCode(parseInt(hex, 16));

    return /[A-Za-z0-9\-._~]/.test(char) ? char : `%${hex.toUpperCase()}`;
  });
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}
