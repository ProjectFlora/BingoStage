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

// Import paths that point into the UI layers. Shared by the static and dynamic import rules below.
const uiLayerPath = '(^|/)(host|effects|i18n)(/|$)';
// The same pattern for an esquery selector regex, which needs `/` escaped.
const uiLayerSelectorPath = uiLayerPath.replaceAll('/', '\\/');
const uiLayerMessage =
  'src/core/ must not import from src/host/, src/effects/, or src/i18n/. Return data and let the UI turn it into text.';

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
    // Root config files and the build tooling in tools/ run in Node.js.
    files: ['*.{js,ts}', 'tools/**/*.ts'],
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
          patterns: [{ regex: uiLayerPath, message: uiLayerMessage }],
        },
      ],
      // `no-restricted-imports` does not check `import()`, so restrict dynamic imports whose path is
      // a string or a template literal without expressions.
      'no-restricted-syntax': [
        'error',
        {
          selector: `ImportExpression > Literal.source[value=/${uiLayerSelectorPath}/]`,
          message: uiLayerMessage,
        },
        {
          selector: `ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.cooked=/${uiLayerSelectorPath}/]`,
          message: uiLayerMessage,
        },
      ],
    },
  },
  prettier,
);
