// 07.12.2026 (Stanislaus: the ChatGPT-login voice switchable at setup and later): shared/model/plan-voice.ts is the one
// home of the switch's words – which accounts carry it (a Codex plan login only), its accessible name per login, its one
// plain line – and the runtime's pointer to it (the voice offer's "why") names it with the same label.
// Owns: these assertions only. Never: a real login, provider or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPlanVoice, PLAN_VOICE_HINT, PLAN_VOICE_LABEL, planVoiceOffLine, planVoiceSwitchName } from '../../../src/shared/model/plan-voice.ts';
import type { Account, AccountState } from '../../../src/shared/model/providers.ts';
import { accountUsable, isUsableState } from '../../../src/shared/model/plan-roles.ts';
import { engineCandidates } from '../../../src/runtime/calls/voice/engine-choice.ts';

test('canPlanVoice: only a Codex plan login (ChatGPT sign-in) – not an OpenAI key, not another plan', () => {
  assert.equal(canPlanVoice({ provider: 'codex', auth: 'cli' }), true);
  assert.equal(canPlanVoice({ provider: 'codex', auth: 'api_key' }), false);
  assert.equal(canPlanVoice({ provider: 'openai', auth: 'api_key' }), false);
  assert.equal(canPlanVoice({ provider: 'claude', auth: 'cli' }), false);
});

test('the switch says what it is, what it uses and that it is unofficial; each login has its own name', () => {
  assert.equal(PLAN_VOICE_LABEL, 'Live voice with my ChatGPT plan');
  assert.match(PLAN_VOICE_HINT, /voice limit/);
  assert.match(PLAN_VOICE_HINT, /Unofficial/);
  assert.match(PLAN_VOICE_HINT, /may stop working any day/);
  assert.equal(planVoiceSwitchName({ label: 'Codex 2' }), 'Live voice with my ChatGPT plan: Codex 2');
});

test('the voice offer without a usable plan says what is really missing, and where (0.3.51 check)', () => {
  const whyWith = (accounts: unknown[]) => {
    const offers = engineCandidates({ accounts: accounts as never, realtime: 'off', mayBill: () => false, liveOn: () => 0 });
    const plan = offers.find((entry) => entry.offer.id === 'codex-live');
    assert.ok(plan, 'ChatGPT Live is offered (not available)');
    assert.equal(plan.offer.available, false);
    return plan.offer.why;
  };
  const login = { id: 'acc_codex', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', priority: 1, home: true };
  assert.equal(whyWith([]), 'needs a ChatGPT plan login in Settings › Models');
  assert.equal(whyWith([{ ...login, planVoice: false }]), `turn on "${PLAN_VOICE_LABEL}" at your ChatGPT plan in Settings › Models`);
  // the switch is on but the login itself is off: never "turn on" a switch that is already on
  assert.equal(whyWith([{ ...login, planVoice: true, enabled: false }]), 'Live voice can\'t run while this ChatGPT account is switched off – switch the account on.', 'the menu says it in the switch row\'s own words');
  assert.equal(whyWith([{ ...login, planVoice: true, state: 'needs_login' }]), 'Live voice can\'t run while this ChatGPT account is signed out – sign in again.');
  // the paid voices point to where they go on – Settings › Voice does not exist
  const paid = engineCandidates({ accounts: [], realtime: 'off', mayBill: () => false, liveOn: () => 0 }).find((entry) => entry.offer.id === 'gpt-live');
  assert.equal(paid?.offer.why, 'paid voices are off – pick one at Voice in Settings › Models');
});

// 11.12.2026 (task 21.1.104, Sara on 0.3.53): the Live switch row says in one plain line why it is off, read from the rule the offer uses
// 11.12.2026 (task 21.1.104, Sara on 0.3.53; Vera's review of #647): the Live switch row and the voice offer read ONE rule
// (plan-roles accountUsable) – this table holds the claim over every state: the row's off line is empty exactly when the
// offer says ChatGPT Live is available, and the menu says the row's sentence.
test('the Live switch row says why it is off exactly when the voice offer is not available – every account state (21.1.104)', () => {
  const states: Record<AccountState, true> = { ok: true, unknown: true, cooling: true, needs_login: true, key_refused: true, error: true, unreachable: true, disabled: true };
  let rows = 0;
  for (const state of Object.keys(states) as AccountState[]) {
    for (const enabled of [true, false]) {
      const account = { id: 'acc_codex', provider: 'codex', auth: 'cli', enabled, state, planVoice: true, priority: 1, home: '/h' } as Account;
      const offer = engineCandidates({ accounts: [account], realtime: 'off', mayBill: () => false, liveOn: () => 0 }).find((entry) => entry.offer.id === 'codex-live')!.offer;
      const line = planVoiceOffLine(account);
      assert.equal(line === undefined, offer.available, `${state}, ${enabled ? 'on' : 'off'}: the row says why exactly when the offer is off`);
      assert.equal(offer.available, accountUsable(account), `${state}, ${enabled ? 'on' : 'off'}: the offer follows the one rule`);
      if (line) assert.equal(offer.why, line, `${state}, ${enabled ? 'on' : 'off'}: the menu and the row say one sentence`);
      rows++;
    }
  }
  assert.equal(rows, 16);
  assert.equal(planVoiceOffLine({ enabled: false, state: 'ok' }), undefined, 'a switch that is off explains itself');
  assert.equal(planVoiceOffLine({ enabled: false, state: 'ok', planVoice: true }), 'Live voice can\'t run while this ChatGPT account is switched off – switch the account on.');
  assert.equal(planVoiceOffLine({ enabled: true, state: 'needs_login', planVoice: true }), 'Live voice can\'t run while this ChatGPT account is signed out – sign in again.');
  assert.match(planVoiceOffLine({ enabled: true, state: 'unreachable', planVoice: true })!, /does not work on this PC/);
});

test('a plan account held back for prepaid credit is still usable for a call – isUsableState adds only that (21.1.104)', () => {
  const account = { enabled: true, state: 'ok', prepaidCreditHeld: true } as Account;
  assert.equal(accountUsable(account), true);
  assert.equal(isUsableState(account), false);
  assert.equal(isUsableState({ ...account, prepaidCreditHeld: undefined }), true);
});
