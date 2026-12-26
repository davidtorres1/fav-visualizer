/**
 * Escapes `\`, `%` and `_` so user input matches literally inside a `LIKE`
 * pattern (TD §4.1 rule 6). Backslash is Postgres's default `LIKE` escape.
 */
export function escapeLike(userInput: string): string {
  return userInput.replace(/[\\%_]/g, '\\$&');
}
