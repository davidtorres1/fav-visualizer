import js from '@eslint/js';
import eslintReact from '@eslint-react/eslint-plugin';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['**/dist/', '**/.output/', '**/.wxt/', '**/coverage/', '**/test-results/']),

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      curly: ['error', 'all'],

      // node:test's describe/test return promises that the runner handles.
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['describe', 'suite', 'test', 'it'] },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['apps/api/**/*.ts'],
    rules: {
      // Fastify plugins are async functions by convention, also when they only declare routes.
      '@typescript-eslint/require-await': 'off',
    },
  },

  // TD §4.1 rule 2: SQL only through tagged templates.
  {
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'unsafe',
          message: 'Use a tagged template (TD §4.1). `.unsafe` is only allowed in db/migrate.ts and db/boss-adapter.ts.',
        },
      ],
    },
  },
  {
    files: ['apps/api/src/db/migrate.ts', 'apps/api/src/db/boss-adapter.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },

  {
    files: ['apps/extension/**/*.ts'],
    languageOptions: { globals: { ...globals.browser, ...globals.webextensions } },
  },

  {
    files: ['apps/web/**/*.{ts,tsx}'],
    // Includes rules-of-hooks and exhaustive-deps; eslint-plugin-react-hooks would duplicate them.
    extends: [eslintReact.configs['recommended-type-checked']],
    languageOptions: { globals: globals.browser },
  },
);
