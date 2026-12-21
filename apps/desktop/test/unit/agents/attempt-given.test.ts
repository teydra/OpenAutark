// Review of PR 884 (21.12.2026): what a live block tells once ("## Read by", context/read-receipts.ts) is marked told as the
// engine attempt starts (agents/turn-attempt.ts `onGiven`) and taken back only when the model never answered it. An answer is
// any word, thought, step or usage – the HTTP engines (anthropic, openai, compatible) send no 'usage' event, so a mark bound to
// it never came there and the receipt repeated at every wake – or a done end.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { setup, type Script } from './fixture.ts';

async function attempt(script: Script): Promise<{ given: number; undone: number }> {
  const h = setup();
  h.state.script = script;
  const seen = { given: 0, undone: 0 };
  const onGiven = () => { seen.given += 1; return () => { seen.undone += 1; }; };
  const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
  await runAttempt(h.services, plan, { ...h.routed(), onGiven }, h.request(), undefined);
  return seen;
}

const ends = (stop: EngineTurnResult['stop']): Script => async () => ({ text: '', stop });

test('an engine that sends words but no usage (the HTTP engines): the live block is told, once', async () => {
  const seen = await attempt(async (input) => { input.onEvent({ type: 'text', delta: 'Done.' }); return { text: 'Done.', stop: 'error', error: { code: 'internal', message: 'cut after the first words' } }; });
  assert.deepEqual(seen, { given: 1, undone: 0 }, 'it answered: told, even though the attempt ended in an error');
});

test('a thought, a step or usage count as an answer as well', async () => {
  for (const event of [{ type: 'reasoning', delta: 'Let me look.' }, { type: 'tool_start', callId: 'c1', name: 'files.read', args: {}, own: true }, { type: 'usage', inputTokens: 3, outputTokens: 1 }] as const) {
    const seen = await attempt(async (input) => { input.onEvent(event); return { text: '', stop: 'interrupted' }; });
    assert.deepEqual(seen, { given: 1, undone: 0 }, event.type);
  }
});

test('a done end without any event keeps it told; an attempt the model never answered takes it back', async () => {
  assert.deepEqual(await attempt(ends('done')), { given: 1, undone: 0 });
  for (const stop of ['interrupted', 'error', 'limit'] as const) assert.deepEqual(await attempt(ends(stop)), { given: 1, undone: 1 }, stop);
  assert.deepEqual(await attempt(async () => { throw new Error('app-server exited'); }), { given: 1, undone: 1 }, 'an engine that threw');
});
