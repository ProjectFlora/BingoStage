// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Platform services that recent Node.js versions also provide, but that `src/core/` must receive
// through an injected interface (storage, random source, network, environment).
const injectedServices = [
  'BroadcastChannel',
  'WebSocket',
  'crypto',
  'fetch',
  'localStorage',
  'navigator',
  'sessionStorage',
];

// Globals that exist only in browsers, plus the services above. `console`, `setTimeout`, `URL`, and
// the other globals that Node.js shares with browsers stay allowed.
const forbiddenCoreGlobals = [
  ...new Set([
    ...Object.keys(globals.browser).filter(
      (name) => !(name in globals.builtin) && !(name in globals['shared-node-browser']),
    ),
    ...injectedServices,
  ]),
];

export default tseslint.config(
  { ignores: ['dist/', 'coverage/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['*.{js,ts}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // `src/core/` stays UI-independent (see AGENTS.md): no DOM or browser globals, and no imports
    // from the UI layers. Platform-specific behavior is injected through interfaces instead.
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...forbiddenCoreGlobals.map((name) => ({
          name,
          message:
            'src/core/ must not use browser globals. Inject platform-specific behavior through an interface.',
        })),
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(host|effects|i18n)(/|$)',
              message:
                'src/core/ must not import from src/host/, src/effects/, or src/i18n/. Return data and let the UI turn it into text.',
            },
          ],
        },
      ],
    },
  },
  prettier,
);
