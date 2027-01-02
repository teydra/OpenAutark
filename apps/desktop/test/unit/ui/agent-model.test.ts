// 26.11.2026 (owner): the agent page's model choice (src/ui/team/agent-model.ts, Profile.tsx). The .tsx cannot be
// imported by node --test, so its wiring is read from the source; the rules live in the .ts file and are asserted directly.
// 16.12.2026: one click, no "Now" and no confirm – the pick is asked of the agent (runtime agents/model-ask.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runningModel, standInWhy, switchRequest } from '../../../src/ui/team/agent-model.ts';
const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';
const HAIKU = 'claude:claude-haiku-5-5';
test('a pick sends the model alone; the other fields stay; an empty one takes the stored pin away', () => {
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS), { agentId: 'ag_1', policy: { pin: OPUS } });
  // who set the pin (pinBy) is the runtime's to write
  const current = { pin: OPUS, pinBy: { name: 'Manager', at: 5 }, effort: 'high' as const, avoid: [SOL] };
  assert.deepEqual(switchRequest('ag_1', current, SOL), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL], pin: SOL } });
  assert.deepEqual(switchRequest('ag_1', current, ''), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL] } });
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS, 'msg_1'), { agentId: 'ag_1', policy: { pin: OPUS }, failed: 'msg_1' }, 'the "too small" card names its answer');
});

test('19.12.2026 (owner): the profile shows the model that runs – in a turn that turn\'s; between turns a pinned agent its pin (or the stand-in routing gives it), the others their last request', () => {
  assert.equal(runningModel({ now: OPUS, pin: SOL, last: HAIKU, next: SOL }), OPUS, 'its turn runs on another model than the pin: that one');
  assert.equal(runningModel({ now: HAIKU, last: OPUS, next: SOL }), HAIKU, 'no pin: the running turn too');
  assert.equal(runningModel({ now: undefined, pin: SOL, last: OPUS }), SOL, 'between turns: the pin the agent accepted is what runs next, whatever the last request used');
  assert.equal(runningModel({ pin: SOL, last: OPUS, next: HAIKU }), HAIKU, 'a stand-in while the pin cannot run');
  assert.equal(runningModel({ last: OPUS, next: SOL }), OPUS, 'no pin: the model of the last request');
  assert.equal(runningModel({ last: OPUS, next: SOL, standIn: true }), SOL, '22.12.2026: the company\'s model cannot run – the one that stands in');
  assert.equal(standInWhy('Claude Opus 5.5 cannot run now (Claude Max signed out) – GPT-6.1 Sol stands in'), 'Stand-in: Claude Opus 5.5 cannot run now (Claude Max signed out)');
  assert.equal(standInWhy('Claude Opus 5.5 cannot run now (Claude Max signed out) – Grok 4.7 stands in, billed per use'), 'Stand-in: Claude Opus 5.5 cannot run now (Claude Max signed out), billed per use');
  assert.equal(runningModel({ pin: 'auto', last: OPUS, next: SOL }), OPUS, "'auto' is no pin");
  assert.equal(runningModel({ next: SOL }), SOL, 'never run: the model its next turn would use');
  assert.equal(runningModel({ pin: SOL }), SOL);
  assert.equal(runningModel({ pin: 'auto' }), undefined);
  assert.equal(runningModel({}), undefined);
});
