// One agent's day, the same test in Secure, in Trust AI and in Full Autark: its turn ends normally, a message wakes it, an alarm
// wakes it, it puts itself to sleep, a Stop holds. Real turns (agents/turn.ts), waits and wakes; only the engine is a script.
// The one difference stands in one place here as it does in the code (agents/go-on.ts): what an end without sleep is.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { signFullAutark } from '../../../src/runtime/security/full-autark.ts';
import { wakeTools } from '../../../src/runtime/tools/builtin/wake.ts';
import { sleepOf } from '../../../src/runtime/waits/sleep.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from './fixture.ts';

const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];
const MINUTE = 60_000;

for (const mode of ['Secure', 'Trust AI', 'Full Autark'] as const) test(`${mode}: a turn ends, a message wakes, an alarm wakes, sleep is sleep, a Stop holds`, async (t) => {
  const h = setup();
  const s = h.services as RuntimeServices;
  const settings = { ...s.settings.get(), security: { mode: mode === 'Secure' ? 'secure' : 'trust' } };
  s.settings = { get: () => settings } as never;
  if (mode === 'Full Autark') signFullAutark(s, DRAWN, 1000);
  s.router = { route: async () => h.route } as never;
  h.context.delta = (input) => ({ text: 'Hello', images: [], lastSeq: h.chats.messages(h.chat.id, { limit: 200 }).at(-1)?.seq ?? input.sinceSeq }); // it reads what stands there
  const clock = new RuntimeClock(s, { timers: { set: () => 0, clear: () => {} } });
  s.scheduler = clock;
  s.waits = new Waits(s).join(clock);
  clock.start(); s.waits.start();
  t.after(async () => { s.waits!.stop(); await clock.stop(); });

  let runs = 0;
  const asleep = () => sleepOf(s, h.tom.id) !== undefined;
  const wakeMe = (args: Record<string, unknown>) => wakeTools[0].run(args as never, { agent: h.tom, runId: `run_${runs}`, mode: 'general', services: s, signal: new AbortController().signal, status: () => {} } as unknown as ToolContext);
  /** A turn with what is due now; while it runs, `does` happens. What it was told. */
  const turn = async (patch: Partial<TurnRequest> = {}, does: () => unknown = () => {}) => {
    const wakes = s.wakes.claim(h.tom.id).filter((wake) => wake.dueAt <= h.clock.now());
    let awake = false;
    h.state.script = async () => {
      awake = !asleep();
      await does();
      return { text: 'OK.', stop: patch.control?.stopKind ? 'interrupted' : 'done' };
    };
    await new TurnExecutor(() => s).execute(h.request({ runId: `run_${++runs}`, reason: wakes[0]?.reason ?? 'message', notes: wakes.map((wake) => ({ text: wake.note ?? '', at: wake.dueAt, reason: wake.reason })), ...patch }));
    s.wakes.done(wakes.map((wake) => wake.id));
    assert.equal(awake, true, 'who works is awake');
    return wakes.map((wake) => wake.note ?? '');
  };
  const writes = () => { h.clock.advance(1000); h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Hello' }); };
  /** The one difference: an end without a decision is sleep, or a question. */
  const justStopped = () => {
    const line = s.wakes.list(h.tom.id).map((wake) => wake.note ?? '').filter((note) => note.startsWith('What can I do next?'));
    assert.deepEqual([asleep(), line.length], mode === 'Full Autark' ? [false, 1] : [true, 0]);
  };

  writes();
  await turn();
  justStopped();

  writes();
  await turn();
  justStopped();

  // It decides to sleep until a time: nothing but that time or a person's line comes.
  writes();
  await turn({}, () => wakeMe({ at: '5m', note: 'the call', sleep: true }));
  assert.equal(asleep(), true);
  assert.deepEqual(s.wakes.list(h.tom.id), []);
  h.clock.advance(5 * MINUTE);
  clock.tick();
  assert.match((await turn())[0], /the call/);
  justStopped();

  // … and without a time.
  writes();
  await turn({}, () => wakeMe({ sleep: true }));
  assert.equal(asleep(), true);
  h.clock.advance(600 * MINUTE);
  clock.tick();
  assert.deepEqual(s.wakes.list(h.tom.id), []);

  // The person's Stop: whatever wakes it then, its end is sleep until they ask for something.
  writes();
  await turn({ control: { lastSeq: 0, steeredSeq: 0, stopKind: 'human' } });
  s.wakes.wake({ agentId: h.tom.id, reason: 'event', note: 'something came' });
  await turn();
  assert.equal(asleep(), true);
  assert.deepEqual(s.wakes.list(h.tom.id), []);
  writes();
  await turn();
  justStopped();
});
