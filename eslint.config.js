import js from '@eslint/js';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/generated/**', 'node_modules/**', 'data/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  { files: ['apps/web/**'], ...hooks.configs.flat.recommended, languageOptions: { globals: globals.browser } },
  {
    // Production code must never see benchmark files or expected answers.
    files: ['apps/**', 'packages/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['**/evals/**', '**/tests/**', '**/intents*'] }] },
  },
  {
    // Genie reaches commerce only over MCP.
    files: ['apps/server/src/genie/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['**/evals/**', '**/tests/**', '**/intents*'], paths: [{ name: '@twiggy/commerce', importNames: ['Commerce'] }] }] },
  },
);
