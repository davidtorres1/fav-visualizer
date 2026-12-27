/** Drops what valid JSON can hold but PostgreSQL can't: NUL characters, and halves of emoji. */
export function cleanText(rawText: string): string {
  return rawText.replaceAll('\u0000', '').toWellFormed();
}
