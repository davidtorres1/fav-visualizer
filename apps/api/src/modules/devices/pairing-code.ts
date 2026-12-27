import { randomInt } from 'node:crypto';

// Without I, O, 0 and 1, which are easy to misread.
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_DIGITS = '23456789';

const randomChars = (charSet: string, charCount: number) =>
  Array.from({ length: charCount }, () => charSet[randomInt(charSet.length)]).join('');

/** A code like `ABCD-2345`: about 1.4 billion of them, valid for minutes and rate-limited. */
export function newPairingCode(): string {
  return `${randomChars(CODE_LETTERS, 4)}-${randomChars(CODE_DIGITS, 4)}`;
}

/** Forgives how a person types the code: case, spaces and a missing dash. */
export function normalizePairingCode(typedCode: string): string {
  const codeChars = typedCode.toUpperCase().replace(/[^A-Z0-9]/g, '');

  return `${codeChars.slice(0, 4)}-${codeChars.slice(4)}`;
}
