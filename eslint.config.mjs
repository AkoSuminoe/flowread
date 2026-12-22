import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'logs/**'] },
  js.configs.recommended,
  {
    files: ['main.js', 'preload.js', 'main/**/*.js', 'stt/**/*.js', 'tests/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['renderer/**/*.mjs'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['scripts/**/*.mjs', 'tests/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['preload.js', 'tests/e2e/**/*.cjs', 'tests/update/run.mjs', 'tests/unit/scroll.test.mjs'],
    languageOptions: { globals: globals.browser },
  },
];
