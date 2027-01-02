// 26.1.15 (review of 25.12.2026): an ACP agent's CLI ends a refused turn with its own "⚠ … quota reached" notice as the answer's
// text. As a text event it said "the model answered": the person's ticks turned bold and the live block's news counted as told, though
// no model had the line. Such a text is held until it can be none; every real answer still comes whole and in order.
// Owns: these assertions only. Never: a real Gemini or Antigravity CLI (the scripted agent of fakes.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FakeAcpTurn } from './fakes.ts';
import { turnInput } from './fakes.ts';
import { setup } from './acp-fixture.ts';

const QUOTA = '\u26A0 Individual quota reached. Your quota will reset later. Resets in 139h14m29s.';
const chunk = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const thought = (text: string) => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });

async function turn(onPrompt: (turn: FakeAcpTurn) => void) {
  const h = setup({ onPrompt });
  const t = turnInput({ runId: 'run_1' });
  const result = await h.engine.run(t.input);
  await h.engine.dispose();
  const events = t.events as any[];
  return { result, events, texts: events.filter((event) => event.type === 'text').map((event) => event.delta as string), types: events.map((event) => event.type as string) };
}

for (const [name, parts] of [['in one piece', [QUOTA]], ['in pieces', ['\u26A0', '\uFE0F Individual quota', ' reached. Resets in 2h.', '\n', '\u26A0 Verification Required']]] as const) {
  test(`acp: the CLI's quota notice ${name} is a limit and no sign of the model`, async () => {
    const { result, texts, types } = await turn((t) => { for (const part of parts) t.update(chunk(part)); t.end('end_turn', { usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15 } }); });
    assert.equal(result.stop, 'limit');
    assert.deepEqual(texts, []);
    assert.equal(types.includes('usage'), false);
  });
}

test('acp: held words go out before the thought or the step that follows them', async () => {
  const thinking = await turn((t) => { t.update(chunk('\u26A0 Careful.')); t.update(thought('Let me look.')); t.update(chunk(' Done.')); t.end(); });
  assert.deepEqual(thinking.types.filter((type) => type === 'text' || type === 'reasoning'), ['text', 'reasoning', 'text']);
  const working = await turn((t) => {
    t.update(chunk('\u26A0 Careful.'));
    t.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read a.ts', kind: 'read', status: 'pending' });
    t.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
    t.end();
  });
  assert.deepEqual(working.types.filter((type) => type === 'text' || type === 'tool_start'), ['text', 'tool_start']);
  assert.equal(working.texts.join(''), '\u26A0 Careful.');
});
