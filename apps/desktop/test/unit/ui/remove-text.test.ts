// The words of "Remove" on an account row (settings/account-actions.ts removeText): a plan row that is not signed in says
// only what is true – nothing stays signed in, nothing travels as a sign-in. The module is bundled with esbuild; what it
// imports (store, rpc, .tsx controls) is stubbed away.
// Owns: these assertions. Never: renders or calls a runtime.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../../helpers/esbuild-gate.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/settings/account-actions.ts');
const bundle = await build({
  entryPoints: [FILE], bundle: true, write: false, format: 'esm', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\./ }, (args) => ({ path: args.path, namespace: 'stub' }));
      const names = ['openExternal', 'platform', 'rpc', 'accounts', 'forgetSignInFailure', 'pushToast', 'clearPlanSignInError', 'showOpenedOnPc', 'openAwaySignIn', 'awayAsk', 'isAway', 'act', 'SIGN_IN', 'signInHint', 'confirm', 'askText'];
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: names.map((name) => `export const ${name} = undefined;`).join(''), loader: 'js' }));
    },
  }],
});
const { removeText } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0]!.text).toString('base64')}`) as { removeText(account: Account): string };

const plan = (patch: Partial<Account>): Account => ({ id: 'acc', provider: 'kimi-cli', label: 'Kimi Code', auth: 'cli', home: '/homes/acc', state: 'needs_login', priority: 0, enabled: true, detected: false, createdAt: 1, ...patch });

test('remove text: a plan row that never signed in has nothing to sign out and no sign-in to keep or take along', () => {
  assert.equal(removeText(plan({})),
    'This company stops using this account. It is not signed in, so there is nothing to sign out. You can add it again under Settings › Models. It also goes from this company\'s other PCs.');
  assert.match(removeText(plan({ thisPcOnly: true })), /other PCs/, 'not shared with others still travels to the own PCs');
});

test('remove text: a signed-in plan (and one whose login ran out) keeps the words about its sign-in', () => {
  for (const patch of [{ state: 'ok' as const }, { state: 'needs_login' as const, email: 'sam@example.com' }]) {
    assert.match(removeText(plan(patch)), /Nothing is signed out: the sign-in stays on this PC.*Their copy of the sign-in goes with it/);
  }
});
