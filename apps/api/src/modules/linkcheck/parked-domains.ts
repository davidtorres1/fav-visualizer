/** Where domains nobody uses anymore lead to: parking services and domain shops. */
const PARKING_SITES = new Set([
  'above.com',
  'afternic.com',
  'bodis.com',
  'buydomains.com',
  'cashparking.com',
  'dan.com',
  'domainmarket.com',
  'hugedomains.com',
  'parkingcrew.net',
  'parklogic.com',
  'sedo.com',
  'sedoparking.com',
  'undeveloped.com',
]);

/** What such pages load, when they're shown at the old address itself. A link to one is no sign. */
const PARKING_RESOURCE =
  /(?:\b(?:src|action)|<link\b[^>]{0,500}\bhref)\s*=\s*["']?(?:https?:)?\/\/[\w.-]*(?:sedoparking\.com|parkingcrew\.net|bodis\.com|parklogic\.com|cashparking\.com|d38psrni17bvxu\.cloudfront\.net|wsimg\.com\/parking-lander)/i;

const FOR_SALE_TITLE =
  /<title[^>]{0,200}>\s*(?:(?:(?:this |the )?domain(?: name)?|(?:[\w-]+\.)+[a-z]{2,}) (?:is|may be) (?:available )?for sale|[^<]{0,200}(?:parked (?:free|domain)|domain (?:is )?parked))/i;

/** These pages are small. A longer one is about something, and may well mention a parking service. */
const MAX_PARKED_PAGE_LENGTH = 64 * 1024;

export function isParkingSite(registrableDomain: string | null): boolean {
  return registrableDomain !== null && PARKING_SITES.has(registrableDomain);
}

export function looksParked(pageHtml: string): boolean {
  return pageHtml.length <= MAX_PARKED_PAGE_LENGTH && (PARKING_RESOURCE.test(pageHtml) || FOR_SALE_TITLE.test(pageHtml));
}

/** Whether a page is worth reading for `looksParked`, by its headers. */
export function mayBeParked(responseHeaders: Record<string, string>): boolean {
  const isHtml = (responseHeaders['content-type'] ?? 'text/html').toLowerCase().includes('html');

  const contentLength = Number(responseHeaders['content-length'] ?? 0);

  return isHtml && contentLength <= MAX_PARKED_PAGE_LENGTH;
}
