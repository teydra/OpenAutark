// 07.12.2026 (Stanislaus: the ChatGPT-login voice switchable at setup and later): shared/model/plan-voice.ts is the one
// home of the switch's words – which accounts carry it (a Codex plan login only), its accessible name per login, its one
// plain line – and the runtime's pointer to it (the voice offer's "why") names it with the same label.
// Owns: these assertions only. Never: a real login, provider or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canPlanVoice, PLAN_VOICE_HINT, PLAN_VOICE_LABEL, planVoiceSwitchName } from '../../../src/shared/model/plan-voice.ts';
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

test('the voice offer without a switched-on plan points to the switch by its label', () => {
  const offers = engineCandidates({ accounts: [], realtime: 'off', mayBill: () => false, liveOn: () => 0 });
  const plan = offers.find((entry) => entry.offer.id === 'codex-live');
  assert.ok(plan, 'ChatGPT Live is offered (not available)');
  assert.equal(plan.offer.available, false);
  assert.equal(plan.offer.why, `turn on "${PLAN_VOICE_LABEL}" on your ChatGPT account`);
});
