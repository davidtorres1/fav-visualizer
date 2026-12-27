import type { LookupAddress } from 'node:dns';
import { lookup as lookupHost } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch, type Response } from 'undici';
import type { FetchedResponse, FetchErrorKind, FetchOptions, HttpFetcher, RedirectHop } from './http-fetcher.ts';
import { isPublicAddress } from './public-address.ts';

const MAX_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const REQUEST_HEADERS = {
  // Many sites refuse clients that don't look like a browser.
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};

const DNS_ERROR_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NODATA', 'EAI_NONAME', 'ENODATA', 'ESERVFAIL']);

const TIMEOUT_ERROR_CODES = new Set(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);

const TLS_ERROR_CODE = /^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_|HOSTNAME_MISMATCH)/;

export interface SafeFetchOptions {
  /** For all redirects and the body together. */
  timeoutMs?: number;
  maxBodyBytes?: number;
  /** Only for tests: hosts with their port, such as `127.0.0.1:4000`, that the guard lets through. */
  allowedHosts?: string[];
  /** Only for tests: replaces DNS. */
  lookupAddresses?: (hostname: string) => Promise<LookupAddress[]>;
}

class FetchError extends Error {
  readonly errorKind: FetchErrorKind;

  constructor(errorKind: FetchErrorKind, message: string) {
    super(message);

    this.errorKind = errorKind;
  }
}

/** Fetches from the public internet only, within limits (TD §7 "Outbound HTTP"). */
export function createSafeFetcher({
  timeoutMs = 10_000,
  maxBodyBytes = 2 * 1024 * 1024,
  allowedHosts = [],
  lookupAddresses = (hostname) => lookupHost(hostname, { all: true }),
}: SafeFetchOptions = {}): HttpFetcher {
  /**
   * The check is part of connecting: the socket goes to the addresses that were
   * checked, so a DNS answer that changes in between can't get around it.
   */
  const lookupPublic: LookupFunction = (hostname, lookupOptions, onAddresses) => {
    lookupAddresses(hostname)
      .then((foundAddresses) => {
        const [firstAddress] = foundAddresses;

        if (!firstAddress) {
          throw new FetchError('dns', `No address for ${hostname}`);
        }

        for (const { address } of foundAddresses) {
          assertPublicAddress(address);
        }

        if (lookupOptions.all) {
          onAddresses(null, foundAddresses);
        } else {
          onAddresses(null, firstAddress.address, firstAddress.family);
        }
      })
      .catch((lookupError: Error) => {
        onAddresses(lookupError, []);
      });
  };

  /** One request, without following a redirect. */
  async function requestOnce(currentUrl: URL, method: 'GET' | 'HEAD', dispatcher: Agent, signal: AbortSignal) {
    const literalAddress = currentUrl.hostname.replace(/^\[|\]$/g, '');

    // These connect without a lookup.
    if (isIP(literalAddress) !== 0 && !allowedHosts.includes(currentUrl.host)) {
      assertPublicAddress(literalAddress);
    }

    return undiciFetch(currentUrl, { method, headers: REQUEST_HEADERS, redirect: 'manual', dispatcher, signal });
  }

  return {
    async fetch(url: string, { method = 'GET' }: FetchOptions = {}) {
      const redirectChain: RedirectHop[] = [];

      // One per call: no connection stays open, and none is shared.
      const dispatcher = new Agent({ connect: { lookup: lookupPublic, timeout: timeoutMs } });

      const signal = AbortSignal.timeout(timeoutMs);

      let finalUrl = url;

      try {
        let currentUrl = parseWebUrl(url);

        for (;;) {
          finalUrl = currentUrl.href;

          const response = await requestOnce(currentUrl, method, dispatcher, signal);

          const redirectTarget = REDIRECT_STATUSES.has(response.status) ? readLocation(response) : null;

          if (!redirectTarget) {
            const { body, isTruncated } = await readBody(response, maxBodyBytes);

            const fetchedResponse: FetchedResponse = {
              outcome: 'response',
              status: response.status,
              finalUrl,
              redirectChain,
              headers: Object.fromEntries(response.headers),
              body,
              isTruncated,
            };

            return fetchedResponse;
          }

          if (redirectChain.length === MAX_REDIRECTS) {
            throw new FetchError('too_many_redirects', `More than ${MAX_REDIRECTS} redirects`);
          }

          redirectChain.push({ url: finalUrl, status: response.status });

          currentUrl = parseWebUrl(redirectTarget, currentUrl);
        }
      } catch (fetchError) {
        return { outcome: 'error', finalUrl, redirectChain, ...describeError(fetchError) };
      } finally {
        // Also ends whatever is still arriving.
        await dispatcher.destroy();
      }
    },
  };
}

function assertPublicAddress(ipAddress: string) {
  if (!isPublicAddress(ipAddress)) {
    throw new FetchError('blocked_address', `${ipAddress} is not a public address`);
  }
}

/** Header text comes one character per byte, while many sites write UTF-8 there. */
function readLocation(response: Response): string | null {
  const rawLocation = response.headers.get('location');

  if (rawLocation === null) {
    return null;
  }

  const utf8Location = Buffer.from(rawLocation, 'latin1').toString('utf8');

  return utf8Location.includes('\uFFFD') ? rawLocation : utf8Location;
}

function parseWebUrl(url: string, baseUrl?: URL): URL {
  const parsedUrl = URL.parse(url, baseUrl?.href);

  if (!parsedUrl || !['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new FetchError('invalid_url', 'Not a web address');
  }

  // `fetch` refuses them, and they don't belong in what gets stored.
  parsedUrl.username = '';
  parsedUrl.password = '';

  return parsedUrl;
}

/** Reads up to the limit, counted after decompressing. */
async function readBody(response: Response, maxBodyBytes: number) {
  const bodyChunks: Uint8Array[] = [];

  let bodySize = 0;

  for await (const bodyChunk of response.body ?? []) {
    bodyChunks.push(bodyChunk as Uint8Array);

    bodySize += (bodyChunk as Uint8Array).byteLength;

    if (bodySize > maxBodyBytes) {
      break;
    }
  }

  return {
    body: Buffer.concat(bodyChunks).subarray(0, maxBodyBytes),
    isTruncated: bodySize > maxBodyBytes,
  };
}

/** `fetch` wraps what went wrong, sometimes more than once. */
function describeError(fetchError: unknown): { errorKind: FetchErrorKind; message: string } {
  let rootError = fetchError;

  while (rootError instanceof Error) {
    const innerError: unknown = rootError instanceof AggregateError ? rootError.errors[0] : rootError.cause;

    if (rootError instanceof FetchError || !(innerError instanceof Error)) {
      break;
    }

    rootError = innerError;
  }

  if (rootError instanceof FetchError) {
    return { errorKind: rootError.errorKind, message: rootError.message };
  }

  if (!(rootError instanceof Error)) {
    return { errorKind: 'connection', message: String(rootError) };
  }

  const errorCode = 'code' in rootError ? String(rootError.code) : '';

  return { errorKind: findErrorKind(rootError.name, errorCode), message: rootError.message || errorCode };
}

function findErrorKind(errorName: string, errorCode: string): FetchErrorKind {
  if (errorName === 'TimeoutError' || TIMEOUT_ERROR_CODES.has(errorCode)) {
    return 'timeout';
  }

  if (DNS_ERROR_CODES.has(errorCode)) {
    return 'dns';
  }

  return TLS_ERROR_CODE.test(errorCode) ? 'tls' : 'connection';
}
