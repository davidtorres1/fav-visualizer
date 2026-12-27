/** Drops NUL characters, the one thing valid JSON can hold that PostgreSQL text can't. */
export function cleanText(rawText: string): string {
  return rawText.replaceAll('\u0000', '');
}
