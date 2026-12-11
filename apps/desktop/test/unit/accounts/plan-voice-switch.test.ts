// 07.12.2026 (Stanislaus: the ChatGPT-login voice switchable at setup and later): shared/model/plan-voice.ts is the one
// home of the switch's words – which accounts carry it (a Codex plan login only), its accessible name per login, its one
// plain line – and the runtime's pointer to it (the voice offer's "why") names it with the same label.
// Owns: these assertions only. Never: a real login, provider or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPlanVoice, PLAN_VOICE_ACCOUNT_OFF, PLAN_VOICE_HINT, PLAN_VOICE_LABEL, planVoiceHint, planVoiceOffLine, planVoiceSwitchName } from '../../../src/shared/model/plan-voice.ts';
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
  // Sara's 0.3.52 check: the switch may show On while its account is Off – calls never use it then (next test), so its line says so
  assert.equal(planVoiceHint({ enabled: true }), PLAN_VOICE_HINT);
  assert.equal(planVoiceHint({ enabled: false }), `Works only while this account is on. ${PLAN_VOICE_HINT}`);
  assert.equal(PLAN_VOICE_ACCOUNT_OFF, 'Works only while this account is on.');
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
  assert.equal(whyWith([{ ...login, planVoice: true, enabled: false }]), 'your ChatGPT plan login is off or signed out on this PC – Settings › Models');
  assert.equal(whyWith([{ ...login, planVoice: true, state: 'needs_login' }]), 'your ChatGPT plan login is off or signed out on this PC – Settings › Models');
  // the paid voices point to where they go on – Settings › Voice does not exist
  const paid = engineCandidates({ accounts: [], realtime: 'off', mayBill: () => false, liveOn: () => 0 }).find((entry) => entry.offer.id === 'gpt-live');
  assert.equal(paid?.offer.why, 'paid voices are off – pick one at Voice in Settings › Models');
});

// 11.12.2026 (task 21.1.104, Sara on 0.3.53): the Live switch row says in one plain line why it is off, read from the rule the offer uses
test('the Live switch row says why it is off while its ChatGPT account is switched off or signed out (21.1.104)', () => {
  assert.equal(planVoiceOffLine({ enabled: true, state: 'ok', planVoice: true }), undefined);
  assert.equal(planVoiceOffLine({ enabled: true, state: 'ok' }), undefined, 'a switch that is off explains itself');
  assert.equal(planVoiceOffLine({ enabled: false, state: 'ok', planVoice: true }), 'Calls can\'t use it while this ChatGPT account is switched off – switch the account on.');
  assert.equal(planVoiceHint({ enabled: false, state: 'ok', planVoice: true }), PLAN_VOICE_HINT, 'the off line is not said twice');
  assert.equal(planVoiceOffLine({ enabled: true, state: 'needs_login', planVoice: true }), 'Calls can\'t use it while this ChatGPT account is signed out – sign in again.');
});
