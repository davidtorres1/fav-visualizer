export interface FetchOptions {
  /** `HEAD` asks for no body. GET by default. */
  method?: 'GET' | 'HEAD';
}

export interface RedirectHop {
  /** The URL that redirected, not where to. */
  url: string;
  status: number;
}

export type FetchErrorKind =
  | 'invalid_url'
  /** Refused by the guard: an address inside a private network. */
  | 'blocked_address'
  | 'dns'
  | 'connection'
  | 'tls'
  | 'timeout'
  | 'too_many_redirects';

interface FetchPath {
  /** The URL that answered, or the one that failed. */
  finalUrl: string;
  redirectChain: RedirectHop[];
}

export interface FetchedResponse extends FetchPath {
  outcome: 'response';
  /** Any status, also 404 and 500. */
  status: number;
  /** Names in lower case. */
  headers: Record<string, string>;
  body: Buffer;
  /** Whether the body was longer than the limit, and cut. */
  isTruncated: boolean;
}

export interface FailedFetch extends FetchPath {
  outcome: 'error';
  errorKind: FetchErrorKind;
  message: string;
}

export type FetchResult = FetchedResponse | FailedFetch;

/** The only way out to the web, for pages and link checks. Injected, so tests use a fake (TD §8). */
export interface HttpFetcher {
  /** Never rejects: a site that fails is an outcome like any other. */
  fetch(url: string, fetchOptions?: FetchOptions): Promise<FetchResult>;
}
