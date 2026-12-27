import { parse as parseDomain } from 'tldts';

/**
 * The registrable domain (eTLD+1) of an http(s) URL, used for grouping and
 * offsite-redirect checks. Private suffixes count (`alice.github.io` stays
 * whole), since each subdomain there is a different site. Hosts with no
 * registrable domain (IPs, `localhost`) return the host itself. Returns null
 * for input that isn't an http(s) URL.
 */
export function registrableDomain(rawUrl: string): string | null {
  const parsedUrl = URL.parse(rawUrl.trim());

  if (!parsedUrl || (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:')) {
    return null;
  }

  const bareHostname = parsedUrl.hostname.replace(/\.$/, '');

  return parseDomain(bareHostname, { allowPrivateDomains: true }).domain ?? bareHostname;
}
