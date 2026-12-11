// 11.12.2026, Sara's round 2 (S7): a German user read the model's own English reasoning headline ("I'm planning to make a
// Rechnungen subfolder …") in the chat header. A thought's headline is shown as it is only to a person who reads English;
// everyone else gets one neutral line in their language. Tool steps and the agent's own sentences never change. In the
// runtime, a reasoning item sets `thinking` on the run's activity and any later step clears it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActivity, RunItem } from '../../../src/shared/model/runs.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { settings } from '../../../src/ui/lib/store.ts';
import { THINKING_TEXT, doingOf, doingText, liveStatus, readsEnglish } from '../../../src/ui/chat/live-text.ts';
import { chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { agent, harness } from '../chat/harness.ts';

const HEADLINE = "I'm planning to make a Rechnungen subfolder";
const inLanguage = (language: string | undefined) => { settings.value = { profile: { name: 'Gabi', ...(language ? { language } : {}) } } as unknown as Settings; };

test('who reads English: no language, "en", "en-US"; doingOf stays pure – the language comes in', () => {
  assert.deepEqual([undefined, '', 'en', 'en-US', 'EN_gb'].map(readsEnglish), [true, true, true, true, true]);
  assert.deepEqual(['de', 'de-AT', 'fr', 'it'].map(readsEnglish), [false, false, false, false]);
  const thought = { step: HEADLINE, thinking: true as const };
  assert.equal(doingOf(thought, 'de-AT'), THINKING_TEXT);
  assert.equal(doingOf(thought, 'fr'), 'Thinking');
  assert.equal(doingOf(thought, 'en'), HEADLINE);
  assert.equal(doingOf(thought), HEADLINE);
});

test('a thought reads "Thinking" to a German profile and as written to an English one; other steps stay', () => {
  const thought = { step: HEADLINE, thinking: true as const };
  inLanguage('de-AT');
  assert.equal(doingText(thought), 'Thinking');
  assert.equal(liveStatus('ag_a', [{ agentId: 'ag_a', ...thought }], () => 'Tom'), 'Thinking');
  assert.equal(liveStatus(undefined, [{ agentId: 'ag_a', ...thought }], () => 'Tom'), 'Tom: thinking');
  assert.equal(doingText({ step: 'Reading rechnung.pdf' }), 'Reading rechnung.pdf', 'a tool step is not a thought');
  assert.equal(doingText({ step: 'Ich lege den Ordner Rechnungen an' }), 'Ich lege den Ordner Rechnungen an', 'the agent\'s own sentence stays');
  inLanguage('en');
  assert.equal(doingText(thought), HEADLINE);
  inLanguage(undefined);
  assert.equal(doingText(thought), HEADLINE);
  settings.value = null;
  assert.equal(doingText(thought), HEADLINE, 'no settings yet: as before');
});

test('the runtime marks a run whose step is a thought; the next tool step clears the mark', () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const home = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Fotos' });
  const tom: AgentActivity = { agentId: 'ag_tom', runId: 'run_tom', conversationId: home.id, note: 'bash', startedAt: 100 };
  h.bus.emit('agent.activity', { active: [tom] });
  const live = chatLiveOf(h.bus)!;
  const item = (kind: RunItem['kind'], name: string, data: RunItem['data'], seq: number): RunItem => ({ id: `ri_${seq}`, runId: 'run_tom', seq, kind, name, data, createdAt: seq });
  h.bus.emit('run.item', item('reasoning', 'reasoning', { summary: `**Planning**\n\n${HEADLINE}.` }, 1));
  assert.equal(live.of(home.id)[0]!.thinking, true);
  assert.ok(live.of(home.id)[0]!.step);
  h.bus.emit('run.item', item('tool_call', 'Read', { callId: 'c1', args: { file_path: 'C:/data/a.pdf' } }, 2));
  assert.equal(live.of(home.id)[0]!.thinking, undefined);
  assert.match(live.of(home.id)[0]!.step ?? '', /a\.pdf/);
});
