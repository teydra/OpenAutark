// B-044 engine stall watchdog (agents/stall-watch.ts, agents/turn-attempt.ts): an engine quiet for
// 10 min (65 min while a tool call runs – the command cap and five minutes, 04.12.2026) is cut and the attempt ends 'unavailable' ("The engine stopped
// responding.") – an account failure, so failover applies; events and call ends restart the quiet time;
// the turn's own abort wins (no stall). B-080: the cut names how long the engine was silent (quietMs); a stall is our own
// engine process, so the account does not cool (accounts/failure.ts). 6.1.23: the account's limits pushes are no sign of a turn's life.
// Owns: these assertions only. Never: real engines or real waiting (fake timers, a manual clock).

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ManualClock } from '../fakes.ts';
import { STALL_IDLE_MS, STALL_LOCAL_WAIT_MS, STALL_MESSAGE, STALL_TOOL_MS, StallWatch } from '../../../src/runtime/agents/stall-watch.ts';
import { MAX_COMMAND_SECONDS } from '../../../src/runtime/tools/builtin/command.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import { canFailover, runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { accountFailure } from '../../../src/runtime/accounts/failure.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import { setup } from './fixture.ts';

const MINUTE = 60_000;

/** Fake timers: `run(ms)` advances the clock and fires what is due. */
function rig(options: { parent?: AbortController; local?: boolean } = {}) {
  const clock = new ManualClock(0);
  let pending: { fn: () => void; at: number } | undefined;
  const timers: Timers = { set: (fn, ms) => { pending = { fn, at: clock.now() + ms }; return pending; }, clear: () => { pending = undefined; } };
  const parent = options.parent ?? new AbortController();
  const watch = new StallWatch({ now: () => clock.now(), parent: parent.signal, timers, ...(options.local ? { local: true } : {}) });
  const run = (ms: number) => {
    const until = clock.now() + ms;
    while (pending && pending.at <= until) { const due = pending; pending = undefined; clock.set(due.at); due.fn(); }
    clock.set(until);
  };
  return { clock, watch, run, parent };
}

test('events restart the quiet time; a running tool call allows the longest command and five minutes', () => {
  const { watch, run } = rig();
  watch.start();
  run(9 * MINUTE);
  watch.activity();
  run(9 * MINUTE);
  assert.equal(watch.stalled, false, 'an event 9 minutes in moves the limit');
  watch.call('call_1', true);
  run(MAX_COMMAND_SECONDS * 1000);
  assert.equal(watch.stalled, false, 'a command may run its whole cap');
  run(STALL_TOOL_MS - MAX_COMMAND_SECONDS * 1000);
  assert.equal(watch.stalled, true);
  assert.ok(STALL_TOOL_MS > MAX_COMMAND_SECONDS * 1000);
  assert.equal(STALL_TOOL_MS, 65 * MINUTE);
});

test('runAttempt: a silent engine is cut after 10 minutes, ends unavailable and may fail over', async () => {
  const h = setup();
  const plan: TurnPlan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, memberCursor: 0, focus: '' } as unknown as TurnPlan;
  let started!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  h.state.script = (input) => new Promise((resolve) => {
    started();
    input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true });
  });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const attempt = runAttempt(h.services, plan, h.routed(), h.request(), undefined);
    await running;
    h.clock.advance(STALL_IDLE_MS);
    mock.timers.tick(STALL_IDLE_MS);
    const result = await attempt;
    assert.equal(result.result.stop, 'error');
    assert.deepEqual(result.result.error, { code: 'unavailable', message: STALL_MESSAGE, details: { stalled: true, quietMs: STALL_IDLE_MS } });
    assert.equal(accountFailure(result.result), 'overload', 'a short cooling for the account, not a sign-in');
    assert.equal(canFailover(result, new AbortController().signal), true, 'no tool ran: another account may take it');
    assert.ok(h.items.some((item) => item.kind === 'note' && (item.data as { stalled?: unknown }).stalled), 'the run journal names the cut');
  } finally {
    mock.timers.reset();
  }
});

test('runAttempt: a tool that reports its status stays alive', async () => {
  const h = setup({ dynamicTools: true, mcp: false });
  const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, memberCursor: 0, focus: '' } as unknown as TurnPlan;
  let started!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  let report!: (note: string) => void;
  let finish!: () => void;
  h.services.tools.get = () => undefined;
  h.services.tools.call = async (_name, _args, ctx) => {
    report = ctx.status;
    started();
    await new Promise<void>((resolve) => { finish = resolve; });
    return { content: [{ type: 'text', text: 'finished' }] };
  };
  let signal!: AbortSignal;
  h.state.script = async (input) => {
    signal = input.signal;
    await input.callTool('shell.exec', {}, 'c1');
    return { text: 'Done', stop: 'done' };
  };
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const attempt = runAttempt(h.services, plan, h.routed(), h.request(), undefined);
    await running;
    for (let minute = 0; minute < 60; minute++) {
      h.clock.advance(MINUTE);
      mock.timers.tick(MINUTE);
      if (minute % 25 === 0) report('Still working');
    }
    assert.equal(signal.aborted, false, 'a reporting tool may keep running beyond the old 45-minute limit');
    finish();
    assert.equal((await attempt).result.stop, 'done');
  } finally { mock.timers.reset(); }
});

test('runAttempt: the person\'s Stop stays an interrupt, never a stall', async () => {
  const h = setup();
  const plan: TurnPlan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, memberCursor: 0, focus: '' } as unknown as TurnPlan;
  const stop = new AbortController();
  h.state.script = (input) => new Promise((resolve) => {
    input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true });
    setImmediate(() => stop.abort(new WorkforceError('cancelled', 'Stopped by the person')));
  });
  const result = await runAttempt(h.services, plan, h.routed(), h.request({ signal: stop.signal }), undefined);
  assert.equal(result.result.stop, 'interrupted');
});

test('task 3.4.32: "local" is the one definition localRuntime – an OpenAI key account whose server is on localhost waits 30 minutes too; the same account in the cloud 10', async () => {
  const silent = async (baseUrl: string) => {
    const h = setup();
    const plan: TurnPlan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, memberCursor: 0, focus: '' } as unknown as TurnPlan;
    h.state.script = (input) => new Promise((resolve) => { input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true }); });
    const routed = { ...h.routed(), account: { ...h.account, provider: 'openai' as const, baseUrl } };
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      let ended = false;
      const attempt = runAttempt(h.services, plan, routed, h.request(), undefined).then((done) => { ended = true; return done; });
      await new Promise((resolve) => setImmediate(resolve));
      h.clock.advance(STALL_IDLE_MS);
      mock.timers.tick(STALL_IDLE_MS);
      await new Promise((resolve) => setImmediate(resolve));
      const cutAtIdle = ended;
      h.clock.advance(STALL_LOCAL_WAIT_MS - STALL_IDLE_MS);
      mock.timers.tick(STALL_LOCAL_WAIT_MS - STALL_IDLE_MS);
      await attempt;
      return cutAtIdle;
    } finally { mock.timers.reset(); }
  };
  assert.equal(await silent('http://localhost:1234/v1'), false, 'on this PC: still waiting at 10 minutes');
  assert.equal(await silent('https://api.openai.com/v1'), true, 'in the cloud: cut at 10 minutes');
});

test('09.12.2026 (task 3.4.32): a model on this PC reading a long prompt may be silent past the old 5 and 10 minutes; once it streams, the idle time applies', () => {
  const { watch, run } = rig({ local: true });
  watch.start();
  run(STALL_IDLE_MS + 5 * MINUTE); // silent for 15 minutes before its first token (a 19k-token prompt on a weak PC)
  assert.equal(watch.stalled, false, 'a local model gets STALL_LOCAL_WAIT_MS before its first token');
  watch.activity(); // first token
  run(STALL_IDLE_MS - 1);
  assert.equal(watch.stalled, false);
  run(1);
  assert.equal(watch.stalled, true, 'streaming, then silent: the usual 10 minutes');
  assert.equal(watch.quietMs, STALL_IDLE_MS);
});
