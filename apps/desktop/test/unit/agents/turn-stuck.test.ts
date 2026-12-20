// Research round 10 (16.12.2026) – stuck detection in one engine attempt (agents/turn-attempt.ts):
// item 1: an engine-native call failing twice in a row with the same arguments is told once, while the turn runs (an app
// note with its next Autark tool result – app-notes.ts; never steered in as a line);
// other arguments end the streak, successful repeats (polling) never count;
// item 2: past TOOL_CALL_FUSE tool calls the attempt is cut – a failed run (budget_exceeded), never 'done', never retried
// by itself, its journal kept so Retry continues.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { takeAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { TOOL_CALL_FUSE } from '../../../src/runtime/agents/stall-watch.ts';
import { healsItself } from '../../../src/runtime/agents/outages.ts';
import { FailedStreak, REPEAT_NUDGE } from '../../../src/runtime/tools/failed-calls.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import { setup } from './fixture.ts';

const planOf = (h: ReturnType<typeof setup>) =>
  ({ agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, thread: 'main', memberCursor: 0, focus: '' }) as unknown as TurnPlan;

type Call = { args: unknown; ok: boolean };

/** One attempt whose engine runs `calls` as native shell calls; what the app told the running turn (app-notes.ts: the
 *  notes waiting for its next Autark tool result, taken after each call – never a steered line), and the journal's items. */
async function attempt(calls: Call[]) {
  const h = setup();
  const items: unknown[] = [];
  Object.assign(h.services, { runs: { list: () => [], start: () => {}, finish: () => {}, updateItem: () => {}, item: (_: string, item: unknown) => { items.push(item); return { id: `ri_${items.length}` }; } } });
  const told: string[] = [];
  const steered: string[] = [];
  let aborted = false;
  const routed = h.routed();
  const request = h.request();
  routed.engine = Object.assign(Object.create(Object.getPrototypeOf(routed.engine)), routed.engine, { steer: async (_run: string, line: string) => { steered.push(line); return true; } });
  h.state.script = async (input: EngineTurnInput) => {
    calls.forEach((call, i) => {
      if (input.signal.aborted) return;
      input.onEvent({ type: 'tool_start', callId: `c${i}`, name: 'shell', args: call.args, own: true });
      input.onEvent({ type: 'tool_end', callId: `c${i}`, ok: call.ok, summary: call.ok ? 'ok' : 'exit 1' });
      told.push(...takeAppNotes(request.runId));
    });
    aborted = input.signal.aborted;
    return aborted ? { text: '', stop: 'interrupted' } : { text: 'All done.', stop: 'done' }; // as a real engine answers its abort
  };
  const result = await runAttempt(h.services, planOf(h), routed, request, undefined);
  assert.deepEqual(steered, [], 'an app notice is never steered in as a line');
  return { result, told, aborted, items };
}

const fail = (cmd: string): Call => ({ args: { command: cmd }, ok: false });
const pass = (cmd: string): Call => ({ args: { command: cmd }, ok: true });

test('the same native call failing twice in a row is told exactly once, while the turn runs', async () => {
  const { told } = await attempt([fail('npm test'), fail('npm test'), fail('npm test'), fail('npm test')]);
  assert.deepEqual(told, [REPEAT_NUDGE]);
});

test('other arguments or a success between two failures end the streak', async () => {
  assert.deepEqual((await attempt([fail('npm test'), fail('npm test -- a'), fail('npm test')])).told, []);
  assert.deepEqual((await attempt([fail('npm test'), pass('npm test'), fail('npm test')])).told, []);
});

test('successful repeats – polling – are never told', async () => {
  assert.deepEqual((await attempt(Array.from({ length: 10 }, () => pass('git status')))).told, []);
});

test('FailedStreak keeps no arguments and counts a new streak anew', () => {
  const streak = new FailedStreak();
  assert.equal(streak.note('shell', { command: 'secret-ish' }, false), undefined);
  assert.equal(streak.note('shell', { command: 'secret-ish' }, false), REPEAT_NUDGE);
  assert.ok(!JSON.stringify(streak).includes('secret-ish'), 'only a hash is kept');
  assert.equal(streak.note('shell', { command: 'other' }, false), undefined);
  assert.equal(streak.note('shell', { command: 'other' }, false), REPEAT_NUDGE);
});

test('past TOOL_CALL_FUSE calls the attempt is cut as a failed run – not done, not retried by itself, its journal kept', async () => {
  const { result, aborted, items } = await attempt(Array.from({ length: TOOL_CALL_FUSE + 50 }, (_, i) => pass(`echo ${i}`)));
  assert.ok(aborted, 'the engine heard the cut');
  assert.equal(result.result.stop, 'error');
  assert.equal(result.result.error?.code, 'budget_exceeded');
  assert.match(result.result.error?.message ?? '', /not finished.*Retry continues/);
  assert.equal(healsItself(result.result.error), false, 'the person continues it, no automatic loop');
  assert.equal(result.toolCalls, TOOL_CALL_FUSE + 1);
  assert.equal(items.filter((item) => (item as { kind: string }).kind === 'tool_result').length, TOOL_CALL_FUSE + 1, 'every call so far stays journaled');
});

test('a long honest turn under the fuse ends done', async () => {
  const { result, aborted } = await attempt(Array.from({ length: TOOL_CALL_FUSE }, (_, i) => pass(`echo ${i}`)));
  assert.equal(aborted, false);
  assert.equal(result.result.stop, 'done');
});
