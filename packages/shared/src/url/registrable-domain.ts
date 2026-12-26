import { parse } from 'tldts';

/**
 * The registrable domain (eTLD+1) of an http(s) URL, used for grouping and
 * offsite-redirect checks. Private suffixes count (`alice.github.io` stays
 * whole), since each subdomain there is a different site. Hosts with no
 * registrable domain (IPs, `localhost`) return the host itself. Returns null
 * for input that isn't an http(s) URL.
 */
export function registrableDomain(input: string): string | null {
  const url = URL.parse(input.trim());

  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;

  const host = url.hostname.replace(/\.$/, '');

  return parse(host, { allowPrivateDomains: true }).domain ?? host;
}
