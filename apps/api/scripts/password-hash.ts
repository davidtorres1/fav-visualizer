import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { LoginRequest } from '@fav/shared';
import { hash as hashPassword } from 'argon2';
import { Value } from 'typebox/value';

// Prints the APP_PASSWORD_HASH line for .env. The password is never echoed,
// logged or taken as an argument, which would leave it in the shell history.

/** The line to put in `.env`. Quoted, since the hash contains `$`. */
export async function passwordHashLine(plainPassword: string): Promise<string> {
  if (!plainPassword) {
    throw new Error('The password is empty.');
  }

  // Otherwise the login route would refuse the password it was made for.
  if (!Value.Check(LoginRequest, { password: plainPassword })) {
    throw new Error('The password is too long.');
  }

  return `APP_PASSWORD_HASH='${await hashPassword(plainPassword)}'`;
}

async function readPasswords(): Promise<string> {
  const silentOutput = new Writable({
    write: (_typedText, _encoding, done) => {
      done();
    },
  });

  const isInteractive = process.stdin.isTTY;

  const passwordPrompt = createInterface({
    input: process.stdin,
    // readline echoes to its output, so give it one that drops everything.
    output: silentOutput,
    terminal: isInteractive,
  });

  // Ctrl+C reaches readline, not the process, while it reads the terminal.
  passwordPrompt.on('SIGINT', () => process.exit(130));

  // Unlike question(), this keeps lines that arrive together and a last line without a newline.
  const inputLines = passwordPrompt[Symbol.asyncIterator]();

  const readLine = async () => {
    const nextLine = await inputLines.next();

    return nextLine.done ? '' : nextLine.value;
  };

  try {
    // Prompts go to stderr, so stdout holds only the result.
    process.stderr.write(isInteractive ? 'Password: ' : '');

    const typedPassword = await readLine();

    if (!isInteractive) {
      return typedPassword;
    }

    process.stderr.write('\nRepeat it: ');

    const repeatedPassword = await readLine();

    process.stderr.write('\n');

    if (typedPassword !== repeatedPassword) {
      throw new Error('The passwords differ.');
    }

    return typedPassword;
  } finally {
    passwordPrompt.close();
  }
}

if (import.meta.main) {
  try {
    console.log(await passwordHashLine(await readPasswords()));
  } catch (hashError) {
    console.error(hashError instanceof Error ? hashError.message : hashError);

    process.exitCode = 1;
  }
}
