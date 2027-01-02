// First-run layer, pure rules (src/ui/onboarding/first-run-model.ts): when the layer shows, the card order
// (B-085: the choice card first, then AI, About you – no voice, team or permission card; the AI card goes back to the
// choice), whether any model can answer and the About card's profile write (name, company; the security mode's write is
// security-model.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { asksPaidUse, firstRunShown, libraryPatch, noUsableModel } from '../../../src/ui/onboarding/first-run-model.ts';

const account = (extra: Partial<Account> = {}): Account => ({ id: 'acc', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', ...extra }) as Account;
const model = (extra: Partial<ModelInfo> = {}): ModelInfo => ({ id: 'codex:m', provider: 'codex', model: 'm', name: 'M', available: true, strengths: {}, accounts: [], tier: 'small', ...extra }) as ModelInfo;
const onboarding = (step: Settings['onboarding']['step']) => ({ onboarding: { completed: false, step } });

test('the layer shows on the owner\'s window until its step is done, never in a preview', () => {
  assert.equal(firstRunShown(onboarding('ai'), true, false), true);
  assert.equal(firstRunShown(onboarding('about'), true, false), true);
  assert.equal(firstRunShown(onboarding('done'), true, false), false);
  assert.equal(firstRunShown(onboarding('ai'), false, false), false, 'a phone or a person never sees it');
  assert.equal(firstRunShown(onboarding('ai'), true, true), false, 'a hidden preview page draws Home');
  assert.equal(firstRunShown(null, true, false), false, 'settings not loaded yet');
});

test('the public-library tick writes only a change: left ticked nothing, unticked publish false', () => {
  assert.equal(libraryPatch(undefined, true), undefined, 'a new PC, left ticked: absent counts as on, no write');
  assert.deepEqual(libraryPatch(undefined, false), { publish: false }, 'unticked on the first run');
  assert.deepEqual(libraryPatch({ publish: true }, false), { publish: false });
  assert.equal(libraryPatch({ publish: false }, false), undefined, 'set up again with sharing already off: kept');
  assert.deepEqual(libraryPatch({ publish: false }, true), { publish: true }, 'ticked again');
});

test('no usable model: a loaded list decides, else a connected account that can serve', () => {
  assert.equal(noUsableModel([model()], []), false);
  assert.equal(noUsableModel([model({ available: false })], [account()]), true, 'a loaded list decides');
  assert.equal(noUsableModel([model({ functions: ['stt'] })], [account()]), true, 'a speech specialist cannot answer');
  assert.equal(noUsableModel([model({ strengths: { chat: -1 } })], [account()]), true, 'nor a model never used for chat');
  assert.equal(noUsableModel([], []), true, 'nothing connected');
  assert.equal(noUsableModel([], [account({ state: 'cooling' })]), false, 'list not loaded yet: a connected account may serve');
  assert.equal(noUsableModel([], [
    account({ state: 'needs_login' }), account({ state: 'error' }), account({ enabled: false }),
  ]), true, 'signed out, broken and off serve no chat');
  assert.equal(noUsableModel([], [account({ provider: 'kimi-cli' })]), false, 'a plan CLI on the ACP engine runs turns like any other');
});

test('08.12.2026: a login billed per use asks for paid use while it is off; the AI card\'s Yes switches it on – an entered key asks nothing (22.12.2026)', () => {
  const routing = (allowPaidFallback: boolean) => ({ routing: { allowPaidFallback } }) as Pick<Settings, 'routing'>;
  const key = account({ plan: 'api' }); // a CLI signed in with an API key
  const entered = account({ provider: 'anthropic', auth: 'api_key', secretId: 'sec_1' });
  assert.equal(asksPaidUse([key], routing(false)), true, 'a CLI signed in with an API key');
  assert.equal(asksPaidUse([entered], routing(false)), false, 'a connected key is there to be used: no second yes');
  assert.equal(asksPaidUse([account({ provider: 'openai', auth: 'env', envVar: 'OPENAI_API_KEY' })], routing(false)), false, 'nor for a key from the environment they picked');
  assert.equal(asksPaidUse([key, entered], routing(false)), false, 'the entered key answers beside the login');
  assert.equal(asksPaidUse([account(), key], routing(false)), false, 'a login beside a plan: the plan answers, and Yes would let paid use in over it');
  assert.equal(asksPaidUse([account({ provider: 'ollama', auth: 'local' }), key], routing(false)), false, 'a login beside a local server: the server answers');
  assert.equal(asksPaidUse([], routing(false)), false, 'no account yet');
  assert.equal(asksPaidUse([key], routing(true)), false, 'allowed already');
  assert.equal(asksPaidUse([account(), account({ provider: 'ollama', auth: 'local' })], routing(false)), false, 'a plan and a local server cost nothing per use');
  assert.equal(asksPaidUse([account({ plan: 'api', enabled: false })], routing(false)), false, 'switched off');
  assert.equal(asksPaidUse([key], null), false, 'settings not loaded yet');
  assert.equal(asksPaidUse([account({ provider: 'elevenlabs', auth: 'api_key' })], routing(false)), false, 'a lone voice/image key runs no turn: allowing would not start the team');
  assert.equal(asksPaidUse([account({ provider: 'fal', auth: 'api_key' }), key], routing(false)), true, 'a media key beside the paid login changes nothing');
  const ai = readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding', 'AiCard.tsx'), 'utf8');
  assert.match(ai, /PAID_KEY_QUESTION = 'This login is billed per use\. Allow Autark to use it\?'/);
  assert.match(ai, /asksPaidUse\(accounts\.value, settings\.value\) && \(\s*<Row label=\{PAID_KEY_QUESTION\}>\s*<ActionButton [^>]*label="Yes"[\s\S]*?updateSettings\(\{ routing: \{ allowPaidFallback: true \} \}\)/);
});
