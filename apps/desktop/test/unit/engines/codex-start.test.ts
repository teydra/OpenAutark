// B-080 (live 08.11.2026, a starved PC: Codex took 2.4–9.5 min to abort a turn, and every request on that thread queued
// behind it): a request Codex queues behind the thread's running turn waits as long as the turn lives – turn/start, an agent
// turn's thread open have no timer; the turn's signal (a Stop, the stall watch, a helper call's
// limit) ends the wait, and a turn Codex starts after that is interrupted at once, so none runs with nobody listening (a thread
// a late thread/start opened leaves again). The open holds the app-server against its idle shutdown; a connection
// that closes while turn/start or the open waits is our own engine process (details.local): one failover, no account cools.
// Owns: these assertions only. Never: a real Codex (scripted app-server over fakes.ts, mock timers).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { recordAccountFailure } from '../../../src/runtime/accounts/failure.ts';
import { canFailover } from '../../../src/runtime/agents/turn-attempt.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { FakeChild, account, fakeFinder, fakeSpawn, testSupervisor, tick, untilSeen, turnInput } from './fakes.ts';

afterEach(() => mock.timers.reset());

async function until(done: () => boolean): Promise<void> {
  await untilSeen(done); // by the wall clock, never a fixed count of ticks (fakes.ts)
}

/** A scripted app-server; `hold` keeps the answers of those methods until `answer` (optionally with the turn id to start). */
function appServer(options: { hold?: string[]; onTurn?: (child: FakeChild, msg: any, turnId: string) => void; startError?: { code: number; message: string } } = {}) {
  const requests: any[] = [];
  const held: any[] = [];
  let child!: FakeChild;
  let turns = 0;
  const reply = (msg: any, turnId?: string) => {
    if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'fake' } });
    else if (msg.method === 'thread/start') child.send({ id: msg.id, result: { thread: { id: 'thr_1' } } });
    else if (msg.method === 'thread/resume') child.send({ id: msg.id, result: { thread: { id: msg.params.threadId } } });
    else if (msg.method === 'thread/inject_items') child.send({ id: msg.id, result: {} });
    else if (msg.method === 'turn/start' && options.startError) child.send({ id: msg.id, error: options.startError });
    else if (msg.method === 'turn/start') {
      const id = turnId ?? `turn_${++turns}`;
      child.send({ id: msg.id, result: { turn: { id, status: 'inProgress' } } });
      options.onTurn?.(child, msg, id);
    } else if (msg.id !== undefined) child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
  };
  const { spawn } = fakeSpawn(({ child: c }) => {
    child = c;
    c.onLine = (msg) => {
      if (!msg.method) return;
      requests.push(msg);
      if (options.hold?.includes(msg.method)) held.push(msg);
      else reply(msg);
    };
  });
  return {
    spawn, child: () => child,
    sent: (method: string) => requests.filter((r) => r.method === method),
    held: (method: string) => held.filter((r) => r.method === method),
    answer: (method: string, turnId?: string) => { const msg = held.find((r) => r.method === method); held.splice(held.indexOf(msg), 1); reply(msg, turnId); },
  };
}

const engine = (spawn: any) => new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', realpath: async (dir) => dir });
const answered = (text: string, ends = true) => (child: FakeChild, msg: any, turnId: string) => {
  const params = { threadId: msg.params.threadId, turnId };
  child.send({ method: 'item/agentMessage/delta', params: { ...params, itemId: `m_${turnId}`, delta: text } });
  child.send({ method: 'item/completed', params: { ...params, item: { id: `m_${turnId}`, type: 'agentMessage', phase: 'final_answer', text } } });
  if (ends) child.send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: turnId, status: 'completed' } } });
};

/** What recordAccountFailure does to the account: [failure, cooled]. */
function recorded(result: EngineTurnResult): [string | undefined, boolean] {
  let cooled = false;
  const accounts = { get: () => account(), markLimited: () => { cooled = true; }, markUnavailable: () => { cooled = true; return true; } };
  return [recordAccountFailure({ accounts: accounts as never, clock: { now: () => 0 } as never }, account(), 'gpt-test', result), cooled];
}

test('a turn/start Codex answers 5 min late runs: done with its text, never "could not start"', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer({ hold: ['turn/start'], onTurn: answered('Late but done.') });
  const e = engine(fake.spawn);
  const running = e.run(turnInput().input);
  await until(() => fake.held('turn/start').length > 0);
  mock.timers.tick(5 * 60_000);
  await tick();
  fake.answer('turn/start');
  const result = await running;
  assert.deepEqual([result.stop, result.text], ['done', 'Late but done.']);
  mock.timers.reset();
  await e.dispose();
});

test('the signal ends a pending turn/start: interrupted; the turn Codex starts afterwards is interrupted at once and reaches nobody', async () => {
  // The late turn writes and still runs: one already over needs no interrupt (codex-early-stop.test.ts).
  const fake = appServer({ hold: ['turn/start'], onTurn: answered('Nobody hears this.', false) });
  const e = engine(fake.spawn);
  const controller = new AbortController();
  const { input, events } = turnInput({ signal: controller.signal });
  const running = e.run(input);
  await until(() => fake.held('turn/start').length > 0);
  controller.abort();
  const result = await running;
  assert.deepEqual([result.stop, result.error?.code], ['interrupted', 'cancelled']);
  const seen = events.length;
  fake.answer('turn/start', 'turn_x');
  await until(() => fake.sent('turn/interrupt').length > 0);
  assert.deepEqual(fake.sent('turn/interrupt').map((r) => r.params), [{ threadId: 'thr_1', turnId: 'turn_x' }]);
  await tick();
  assert.equal(events.length, seen, 'none of turn_x\'s notifications reach the ended turn');
  await e.dispose();
});

test('the connection closing while turn/start or the open waits is our own engine process: local, one failover, no cooling', async () => {
  for (const [method, message] of [['turn/start', 'The Codex connection on this PC closed before the turn started.'], ['thread/start', 'Codex could not open the session.']]) {
    const fake = appServer({ hold: [method] });
    const e = engine(fake.spawn);
    const running = e.run(turnInput().input);
    await until(() => fake.held(method).length > 0);
    fake.child().exit(1);
    const result = await running;
    await e.dispose();
    assert.deepEqual([result.error?.code, result.error?.message, result.error?.details?.local], ['unavailable', message, true], method);
    assert.deepEqual(recorded(result), ['overload', false], method);
    assert.equal(canFailover({ result, streamed: '', reasoning: '', toolCalls: 0, usage: { inputTokens: 0, outputTokens: 0 }, ms: 1 }, new AbortController().signal), true);
  }
});
