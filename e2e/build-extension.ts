import { execFileSync } from 'node:child_process';
import { API_ORIGIN, EXTENSION_OUT_DIR, REPO_DIR } from './environment.ts';

/** The real extension, except that it talks to the API of these tests. */
export default function buildExtension() {
  execFileSync('pnpm', ['--filter', '@fav/extension', 'build'], {
    cwd: REPO_DIR,
    env: { ...process.env, WXT_API_ORIGIN: API_ORIGIN, WXT_OUT_DIR: EXTENSION_OUT_DIR },
    stdio: 'inherit',
  });
}
