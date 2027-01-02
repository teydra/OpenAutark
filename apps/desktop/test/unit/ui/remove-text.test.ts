// The words of "Remove" on an account row (settings/account-actions.ts removeText): a plan row that is not signed in says
// only what is true – nothing stays signed in, nothing travels as a sign-in. 23.12.2026: a signed-in plan goes from all the
// person's companies and PCs, and the text says so, with what stays and the way to stop it in one company only.
// The module is bundled with esbuild; what it imports (store, rpc, .tsx controls) is stubbed away, but for the plans' names.
// Owns: these assertions. Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../../../scripts/esbuild-api.mjs';
import type { Account } from '../../../src/shared/model/providers.ts';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/settings/account-actions.ts');
const bundle = await build({
  entryPoints: [FILE], bundle: true, write: false, format: 'esm', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\./ }, (args) => ({ path: args.path, namespace: 'stub' }));
      const names = ['openExternal', 'platform', 'rpc', 'people', 'accounts', 'forgetSignInFailure', 'pushToast', 'clearPlanSignInError', 'showOpenedOnPc', 'openAwaySignIn', 'awayAsk', 'isAway', 'forgetClosedSignIn', 'act', 'SIGN_IN', 'signInHint', 'confirm', 'askText'];
      const contents = [...names.map((name) => `export const ${name} = undefined;`), `export const PROVIDER_NAMES = { claude: 'Claude Code', codex: 'Codex' };`].join('');
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents, loader: 'js' }));
    },
  }],
});
const { removeText, signOutText } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0]!.text).toString('base64')}`) as {
  removeText(account: Account, shared?: boolean): string; signOutText(account: Account): string;
};

const plan = (patch: Partial<Account>): Account => ({ id: 'acc', provider: 'kimi-cli', label: 'Kimi Code', auth: 'cli', home: '/homes/acc', state: 'needs_login', priority: 0, enabled: true, detected: false, createdAt: 1, ...patch });
const OFF = ' To stop using it in this company only, turn it off instead.';
const REST = ` A PC that is off follows once it is on again; for a lost one, end the sign-in at the provider.${OFF}`;

test('remove text: where an employer\'s or another CEO\'s plans show too, it promises nothing about one that is not the person\'s own, and nothing for their other PCs', () => {
  assert.equal(removeText(plan({ state: 'ok', email: 'sam@example.com' }), true),
    `This company stops using sam@example.com, on its other PCs too. If it is your own plan, it also goes from your other companies on this PC and is signed out here.${OFF}`);
});

test('remove text: the sign-in the program itself has on this PC stays, and the text says whose', () => {
  for (const patch of [{ home: undefined }, { detected: true }]) {
    assert.match(removeText(plan({ provider: 'claude', state: 'ok', ...patch })), / The sign-in Claude Code itself has on this PC stays\. A PC that is off/);
    for (const shared of [false, true]) assert.doesNotMatch(removeText(plan({ provider: 'claude', state: 'ok', ...patch }), shared), /signs it out|signed out here/, 'and it does not say the opposite');
  }
});
