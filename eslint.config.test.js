// @ts-check
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Regression checks for the `src/core/` isolation rules in eslint.config.js. Each case lints a code
// snippet as if it were a file in `src/core/` and reports the rule IDs that fired.
const eslint = new ESLint();

/** @param {string} code */
async function coreRuleIds(code) {
  const [result] = await eslint.lintText(code, { filePath: 'src/core/isolation-check.ts' });
  return (result?.messages ?? []).map((message) => message.ruleId);
}

describe('src/core/ import isolation', () => {
  it.each(['../host', '../effects/simple', '../i18n/index'])(
    'rejects a static import from %s',
    async (path) => {
      expect(await coreRuleIds(`import '${path}';\n`)).toContain('no-restricted-imports');
    },
  );

  it.each(["'../host'", "'../effects/simple'", '`../i18n/index`'])(
    'rejects a dynamic import from %s',
    async (path) => {
      expect(await coreRuleIds(`void import(${path});\n`)).toContain('no-restricted-syntax');
    },
  );

  it('allows imports inside src/core/', async () => {
    expect(await coreRuleIds("import './draw';\nvoid import('./state');\n")).toEqual([]);
  });

  it('allows paths that only contain a layer name as part of a longer name', async () => {
    expect(await coreRuleIds("void import('./hosting');\n")).toEqual([]);
  });
});
