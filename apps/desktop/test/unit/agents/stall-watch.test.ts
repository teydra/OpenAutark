// B-044 engine stall watchdog (agents/stall-watch.ts, agents/turn-attempt.ts): an engine quiet for
// 10 min (65 min while a tool call runs; longer than any call of ours stays open – a command goes on by itself, 2.1.2027) is cut and the attempt ends 'unavailable' ("The engine stopped
// responding.") – an account failure, so failover applies; events and call ends restart the quiet time;
// the turn's own abort wins (no stall). B-080: the cut names how long the engine was silent (quietMs); a stall is our own
// engine process, so the account does not cool (accounts/failure.ts). 6.1.23: the account's limits pushes are no sign of a turn's life.
// Owns: these assertions only. Never: real engines or real waiting (fake timers, a manual clock).

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ManualClock } from '../fakes.ts';
import { STALL_IDLE_MS, STALL_LOCAL_WAIT_MS, STALL_MESSAGE, STALL_TOOL_MS, StallWatch, sameFailure, stallError, stallLine } from '../../../src/runtime/agents/stall-watch.ts';
import { MAX_STAY_SECONDS } from '../../../src/runtime/waits/late.ts';
import type { Timers } from '../../../src/shared/flow/timers.ts';
import { canFailover, runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { accountFailure, recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { account } from '../models/harness.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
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

test('quiet for 10 minutes: the attempt is cut as unavailable', () => {
  const { watch, run } = rig();
  watch.start();
  run(STALL_IDLE_MS - 1);
  assert.equal(watch.signal.aborted, false);
  run(1);
  assert.equal(watch.stalled, true);
  assert.ok(watch.signal.aborted);
  const reason = watch.signal.reason as WorkforceError;
  assert.ok(reason instanceof WorkforceError && reason.code === 'unavailable' && reason.message === STALL_MESSAGE);
});

test('events restart the quiet time; a running tool call allows more than the longest stay with a call', () => {
  const { watch, run } = rig();
  watch.start();
  run(9 * MINUTE);
  watch.activity();
  run(9 * MINUTE);
  assert.equal(watch.stalled, false, 'an event 9 minutes in moves the limit');
  watch.call('call_1', true);
  run(MAX_STAY_SECONDS * 1000);
  assert.equal(watch.stalled, false, 'a call may be stayed with as long as an agent can choose');
  run(STALL_TOOL_MS - MAX_STAY_SECONDS * 1000);
  assert.equal(watch.stalled, true);
  assert.ok(STALL_TOOL_MS > MAX_STAY_SECONDS * 1000);
  assert.equal(STALL_TOOL_MS, 65 * MINUTE);
});

test('a call that ended counts as an event; the limit is the idle one again', () => {
  const { watch, run } = rig();
  watch.start();
  watch.call('call_1', true);
  run(30 * MINUTE);
  watch.call('call_1', false);
  run(STALL_IDLE_MS - 1);
  assert.equal(watch.stalled, false);
  run(1);
  assert.equal(watch.stalled, true);
});

test('the turn\'s own abort is never a stall', () => {
  const b = rig();
  b.watch.start();
  b.parent.abort(new WorkforceError('cancelled', 'Stopped'));
  b.run(STALL_IDLE_MS);
  assert.equal(b.watch.stalled, false);
  assert.ok(b.watch.signal.aborted, 'the engine still sees the Stop');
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

/** 6.1.23: an attempt that hangs until its signal aborts; `minutes(n)` passes n minutes with a limits push of the account in each, as Codex sends them for a neighbour's work. */
async function besideBusyTurn() {
  const h = setup();
  const plan = { agent: h.tom, mode: GENERAL_MODE, conversationId: h.chat.id, memberCursor: 0, focus: '' } as unknown as TurnPlan;
  const readings: number[] = [];
  h.services.accounts.updateLimits = (_id, limits) => { readings.push(limits.windows[0]!.usedPercent); };
  let input!: EngineTurnInput;
  let finish!: () => void;
  let started!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  h.state.script = (given) => new Promise((resolve) => {
    input = given;
    finish = () => resolve({ text: 'Done.', stop: 'done' });
    given.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true });
    started();
  });
  mock.timers.enable({ apis: ['setTimeout'] });
  const attempt = runAttempt(h.services, plan, h.routed(), h.request(), undefined);
  await running;
  let used = 0;
  const minutes = (count: number) => {
    for (let i = 0; i < count; i++) {
      h.clock.advance(MINUTE);
      mock.timers.tick(MINUTE);
      input.onEvent({ type: 'limits', limits: { windows: [{ name: '5h', windowMinutes: 300, usedPercent: ++used }], readAt: h.clock.now() } });
    }
  };
  return { attempt, input, minutes, readings, finish: () => finish() };
}

test('6.1.23 runAttempt: limits pushes of the account keep no silent turn alive – cut after 10 minutes, each reading still noted', async () => {
  try {
    const t = await besideBusyTurn();
    t.minutes(9);
    assert.equal(t.input.signal.aborted, false, 'nine minutes are allowed');
    assert.deepEqual(t.readings, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'the account still gets every reading');
    t.minutes(1);
    const cut = t.input.signal.aborted;
    t.finish(); // so that a turn that was not cut ends the test, not its time limit
    assert.equal(cut, true, 'ten minutes without a sign of its own');
    assert.deepEqual((await t.attempt).result.error, { code: 'unavailable', message: STALL_MESSAGE, details: { stalled: true, quietMs: STALL_IDLE_MS } });
  } finally { mock.timers.reset(); }
});

test('6.1.23 runAttempt: beside the same pushes a turn that works is not cut, nor one whose call runs long', async () => {
  try {
    const t = await besideBusyTurn();
    for (let i = 0; i < 4; i++) { t.minutes(9); t.input.onEvent({ type: 'reasoning', delta: 'on it ' }); }
    assert.equal(t.input.signal.aborted, false, 'a word every nine minutes');
    t.input.onEvent({ type: 'tool_start', callId: 'c1', name: 'shell', args: {}, own: true });
    t.minutes(60);
    assert.equal(t.input.signal.aborted, false, 'a call may run an hour');
    t.input.onEvent({ type: 'tool_end', callId: 'c1', ok: true, summary: 'built' });
    t.minutes(9);
    t.finish();
    assert.equal((await t.attempt).result.stop, 'done');
  } finally { mock.timers.reset(); }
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

test('B-080: the cut names how long the engine was silent – 70 min of activity, then 10 min of silence is 10 min, not 80', () => {
  const { watch, run } = rig();
  watch.start();
  for (let minute = 0; minute < 70; minute++) { run(MINUTE); watch.activity(); }
  assert.equal(watch.quietMs, undefined, 'no cut yet');
  run(STALL_IDLE_MS);
  assert.equal(watch.stalled, true);
  assert.equal(watch.quietMs, STALL_IDLE_MS);
});

test('B-080: a stall is our own engine process – the turn may fail over once, the account stays usable', () => {
  let cooled = false;
  const accounts = { get: () => undefined, markLimited: () => { cooled = true; }, markUnavailable: () => { cooled = true; return true; } };
  const result = { text: '', stop: 'error' as const, error: stallError() };
  assert.equal(recordAccountFailure({ accounts: accounts as never, clock: new ManualClock(0) }, account('acc_claude', 'claude'), 'claude-opus-5-5', result), 'overload');
  assert.equal(cooled, false, 'no cooling for any agent');
  assert.equal(canFailover({ result, streamed: '', reasoning: '', toolCalls: 0, usage: { inputTokens: 0, outputTokens: 0 }, ms: 1 }, new AbortController().signal), true);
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

test('09.12.2026: the local allowance has an end, and starts again for the next request (after a tool result)', () => {
  const a = rig({ local: true });
  a.watch.start();
  a.run(STALL_LOCAL_WAIT_MS - 1);
  assert.equal(a.watch.stalled, false);
  a.run(1);
  assert.equal(a.watch.stalled, true, 'a model silent for 30 minutes really stopped');
  assert.equal(a.watch.quietMs, STALL_LOCAL_WAIT_MS);

  const b = rig({ local: true });
  b.watch.start();
  b.watch.activity();
  b.watch.call('c1', true);
  b.run(MINUTE);
  b.watch.call('c1', false); // the result goes to the model, which reads the prompt again
  b.run(STALL_IDLE_MS + 5 * MINUTE);
  assert.equal(b.watch.stalled, false);
  b.run(STALL_LOCAL_WAIT_MS);
  assert.equal(b.watch.stalled, true);

  const cloud = rig();
  cloud.watch.start();
  cloud.run(STALL_IDLE_MS);
  assert.equal(cloud.watch.stalled, true, 'every other engine: 10 minutes, as before');
});

test('09.12.2026: the person reads one plain line for a cut turn', () => {
  assert.equal(stallLine(STALL_IDLE_MS), 'The model stopped answering (nothing for 10 minutes).');
  assert.equal(stallLine(MINUTE), 'The model stopped answering (nothing for 1 minute).');
  assert.equal(stallLine(), 'The model stopped answering.');
});

test('Felix 09.12.2026: two stall lines of one request are one failure, whatever their minutes; other errors only when equal', () => {
  assert.equal(sameFailure(stallLine(30 * 60_000), stallLine(10 * 60_000)), true);
  assert.equal(sameFailure(stallLine(), stallLine(10 * 60_000)), true);
  assert.equal(sameFailure('The turn failed.', 'The turn failed.'), true);
  assert.equal(sameFailure('The turn failed.', stallLine(10 * 60_000)), false);
  assert.equal(sameFailure(undefined, stallLine()), false);
});
