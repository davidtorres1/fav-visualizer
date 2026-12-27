import { fileURLToPath } from 'node:url';

export const REPO_DIR = fileURLToPath(new URL('../', import.meta.url));

/** Not the ports of `pnpm dev`, which may be running. */
export const API_PORT = 3100;

export const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;

export const WEB_PORT = 5273;

export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;

/** Made anew for each run, so it never touches the bookmarks of `pnpm dev`. */
export const DATABASE_NAME = 'fav_e2e';

export const APP_PASSWORD = 'e2e password';

/** Where the extension for these tests is built, apart from the one in daily use. */
export const EXTENSION_OUT_DIR = '.output/e2e';

export const EXTENSION_DIR = `${REPO_DIR}apps/extension/${EXTENSION_OUT_DIR}/chrome-mv3`;
