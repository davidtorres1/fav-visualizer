import { normalizeUrl } from '@fav/shared';

/** The web address someone typed, with `https://` if they left that out. Null if it isn't one. */
export function completeUrl(typedUrl: string): string | null {
  const trimmedUrl = typedUrl.trim();

  // More than one address, or a piece of text. Browsers would make something of it.
  if (/\s/.test(trimmedUrl)) {
    return null;
  }

  if (normalizeUrl(trimmedUrl).ok) {
    return trimmedUrl;
  }

  // Not `mailto:me@example.com`.
  const looksLikeAddress = /^[^@:/]+\.[^@:/]+(:\d+)?([/?#].*)?$/.test(trimmedUrl);

  const fullUrl = `https://${trimmedUrl}`;

  return looksLikeAddress && normalizeUrl(fullUrl).ok ? fullUrl : null;
}
