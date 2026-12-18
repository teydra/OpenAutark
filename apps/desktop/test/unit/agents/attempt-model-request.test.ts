// What one engine attempt hands the Context view (agents/turn-attempt.ts → context/model-request.ts): an engine's record
// counts its work from the moment it was sent the turn, also when the record itself comes later – Claude Code's is made at the
// first answer, up to a second after work rows may have been journaled.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { modelRequest } from '../../../src/runtime/context/model-request.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineContext } from '../../../src/shared/text/context-text.ts';
import { setup, type Script } from './fixture.ts';

const BODY = { system: 'I am Tom.', stdin: { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } } };

async function recorded(script: (note: (data: Record<string, unknown>) => void) => Script): Promise<EngineContext> {
  const h = setup({ sessions: true });
  const note = (data: Record<string, unknown>) => { h.services.runs.item('run_1', { kind: 'note', data, effectStatus: 'none' }); };
  note({ commentary: true, text: 'an attempt before this one' });
  h.state.script = script(note);
  const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' } as unknown as TurnPlan;
  await runAttempt(h.services, plan, h.routed(), h.request(), undefined);
  return JSON.parse(modelRequest(h.services, h.tom.id)[0]!.text) as EngineContext;
}

test("work journaled before a late record is in it; a line that went out with the turn's input is not there twice", async () => {
  const context = await recorded((note) => async (input) => {
    note({ steered: true, said: 'already in the input' });
    input.beforeDispatch?.();
    note({ commentary: true, text: 'the first step' });
    input.onRequest?.('engine', BODY);
    note({ commentary: true, text: 'the second step' });
    return { text: 'Done.', stop: 'done' };
  });
  assert.deepEqual(context.work, [{ kind: 'update', text: 'the first step' }, { kind: 'update', text: 'the second step' }, { kind: 'answer', text: 'Done.' }]);
});

test('an engine that does not say when it sends counts from the start of its turn', async () => {
  const context = await recorded((note) => async (input) => {
    note({ commentary: true, text: 'the first step' });
    input.onRequest?.('engine', BODY);
    return { text: 'Done.', stop: 'done' };
  });
  assert.deepEqual(context.work, [{ kind: 'update', text: 'the first step' }, { kind: 'answer', text: 'Done.' }]);
});
