// A Stop right after a Codex turn's start ends the turn in Codex too (engines/codex/interrupt.ts). Codex 0.180.0 answers
// turn/start before the turn is active and refuses turn/interrupt until then, so the Stop is asked again. The thread is free only
// when turn/completed came for the stopped turn or the connection closed: until then nothing else is sent on it, the next message
// gets a new session after STOP_WAIT_MS, and STOP_END_MS after the Stop the app-server restarts.
// Owns: these assertions only. Never: a real Codex (scripted app-server over fakes.ts, mock timers).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { STOP_END_MS, STOP_WAIT_MS } from '../../../src/runtime/engines/codex/interrupt.ts';
import { PACE } from '../../../src/shared/flow/again.ts';
import { FakeChild, fakeFinder, fakeSpawn, testSupervisor, tick, turnInput, untilSeen } from './fakes.ts';

afterEach(() => mock.timers.reset());

/** An app-server like codex 0.180.0: a turn is `active` only when the test says so, and an interrupt counts only for the active turn. */
function appServer(options: { holdStart?: boolean; refusal?: string; neverEnds?: boolean; holdClean?: boolean } = {}) {
  const asked: string[] = [];
  const sent: string[] = []; // every request that names a thread
  const processes: FakeChild[] = [];
  const starts: any[] = [];
  const cleans: (() => void)[] = []; // the answers held back by holdClean
  const running = new Set<string>();
  let active: string | undefined;
  let child!: FakeChild;
  const complete = (id: string, status: string) => {
    running.delete(id);
    if (active === id) active = undefined;
    child.send({ method: 'turn/completed', params: { threadId: 'thr_1', turn: { id, status } } });
  };
  const answerStart = (n: number) => {
    running.add(`turn_${n}`);
    child.send({ id: starts[n - 1].id, result: { turn: { id: `turn_${n}`, status: 'inProgress' } } });
  };
  const { spawn } = fakeSpawn((call) => {
    child = call.child;
    processes.push(child);
    child.onLine = (msg) => {
      if (!msg.method || msg.id === undefined) return;
      const ok = (result: unknown) => child.send({ id: msg.id, result });
      const refuse = (message: string) => child.send({ id: msg.id, error: { code: -32600, message } });
      if (msg.params?.threadId) sent.push(msg.method);
      switch (msg.method) {
        case 'initialize': return ok({ userAgent: 'fake' });
        case 'thread/start': return ok({ thread: { id: 'thr_1' } });
        case 'thread/resume': return ok({ thread: { id: msg.params.threadId } });
        case 'turn/start': starts.push(msg); if (!options.holdStart) answerStart(starts.length); return;
        case 'turn/interrupt':
          asked.push(msg.params.turnId);
          if (options.refusal) return refuse(options.refusal);
          if (options.neverEnds) return ok({});
          if (!active) return refuse('no active turn to interrupt');
          if (active !== msg.params.turnId) return refuse(`expected active turn id ${msg.params.turnId} but found ${active}`);
          ok({});
          return complete(active, 'interrupted');
        case 'thread/unsubscribe': case 'thread/inject_items': return ok({});
        case 'thread/backgroundTerminals/clean': if (options.holdClean) return void cleans.push(() => refuse('nope')); return refuse('nope');
        default: refuse('nope');
      }
    };
  });
  return {
    spawn, asked, sent, processes, starts, running, cleans, answerStart, complete, child: () => child,
    activate: (id: string, tell = true) => { active = id; if (tell) child.send({ method: 'turn/started', params: { threadId: 'thr_1', turn: { id, status: 'inProgress' } } }); },
  };
}

const engineOf = (fake: ReturnType<typeof appServer>, deps: object = {}) => new CodexEngine({ supervisor: testSupervisor(fake.spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', realpath: async (dir) => dir, ...deps });
const settle = async () => { for (let i = 0; i < 30; i++) await tick(); };

/** A turn stopped once Codex answered turn/start and before the turn is active; the first ask is refused. */
async function stoppedEarly(options: Parameters<typeof appServer>[0] = {}, deps: object = {}, patch: object = {}) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer(options);
  const engine = engineOf(fake, deps);
  const stop = new AbortController();
  const turn = engine.run(turnInput({ signal: stop.signal, ...patch }).input);
  await untilSeen(() => fake.running.has('turn_1'), 'turn/start answered');
  await settle();
  stop.abort();
  await untilSeen(() => fake.asked.length > 0, 'the first ask');
  await settle();
  assert.deepEqual(fake.asked, ['turn_1'], 'asked once');
  return { fake, engine, turn };
}

test('stopped before turn/start answered: the late turn is asked until it ends, though nobody listens to its thread any more', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer({ holdStart: true });
  const engine = engineOf(fake);
  const stop = new AbortController();
  const turn = engine.run(turnInput({ signal: stop.signal }).input);
  await untilSeen(() => fake.starts.length === 1, 'turn/start');
  stop.abort();
  assert.equal((await turn).stop, 'interrupted');
  fake.answerStart(1);
  await untilSeen(() => fake.asked.length === 1, 'the first ask');
  await settle();
  fake.activate('turn_1', false);
  mock.timers.tick(PACE.stop.first);
  await settle();
  assert.deepEqual([fake.asked, fake.running.size], [['turn_1', 'turn_1'], 0], 'the late turn runs on in Codex');
  await engine.dispose();
});

/** A turn stopped before turn/start answered, and the person's next message on its thread right after. */
async function nextMessage(signal = new AbortController().signal) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer({ holdStart: true });
  const engine = engineOf(fake);
  const stop = new AbortController();
  const first = engine.run(turnInput({ signal: stop.signal }).input);
  await untilSeen(() => fake.starts.length === 1, 'turn/start');
  stop.abort();
  const { session } = await first;
  const next = engine.run(turnInput({ runId: 'run_2', session, signal }).input);
  await settle();
  assert.equal(fake.starts.length, 1, 'sent now, Codex would add the message to the stopped turn');
  return { fake, engine, next };
}

test('a Stop also ends a message that waits for the stopped turn: nothing of it is sent', async () => {
  const stop = new AbortController();
  const { fake, engine, next } = await nextMessage(stop.signal);
  stop.abort();
  assert.equal((await next).stop, 'interrupted');
  assert.equal(fake.starts.length, 1);
  await engine.dispose();
});

/** The caller of a stopped turn is released after 10 s, though Codex has not ended the turn; its session. */
async function released(turn: Promise<any>) {
  mock.timers.tick(10_000);
  const result = await turn;
  assert.equal(result.stop, 'interrupted');
  return result.session;
}

/** The next message on the thread: nothing of it is sent, and after STOP_WAIT_MS, not before, it gets a new session. */
async function renewed(fake: ReturnType<typeof appServer>, engine: CodexEngine, session: unknown) {
  const from = fake.sent.length;
  const results: any[] = [];
  void engine.run(turnInput({ runId: 'run_n', session }).input).then((r) => results.push(r));
  await settle();
  mock.timers.tick(STOP_WAIT_MS - 1);
  await settle();
  assert.equal(results.length, 0, 'it waits');
  mock.timers.tick(1);
  await untilSeen(() => results.length === 1, 'the renewal');
  assert.deepEqual([results[0].stop, results[0].error?.details?.rebase], ['error', true]);
  assert.deepEqual(fake.sent.slice(from).filter((method) => method !== 'turn/interrupt'), [], 'sent on the busy thread');
}

/** The next message on a free thread runs as a turn of its own. */
async function goesOn(fake: ReturnType<typeof appServer>, engine: CodexEngine, session: unknown) {
  const next = engine.run(turnInput({ runId: 'run_3', session }).input);
  await untilSeen(() => fake.starts.length === 2, 'the next turn/start');
  await settle();
  fake.complete('turn_2', 'completed');
  assert.equal((await next).stop, 'done');
  await engine.dispose();
}

test('a late tool call of the stopped turn never runs as the next message\'s, also while that one waits', async () => {
  const { fake, engine, turn } = await stoppedEarly({ neverEnds: true });
  const session = await released(turn);
  const call = async (id: number) => {
    fake.child().send({ id, method: 'item/tool/call', params: { threadId: 'thr_1', turnId: 'turn_1', callId: `call_${id}`, tool: 'tasks__create', arguments: { title: 'late' } } });
    const answer = () => fake.child().lines.find((line: any) => line.id === id && !line.method) as any;
    await untilSeen(() => Boolean(answer()), 'an answer to the call');
    return Boolean(answer().error);
  };
  assert.equal(await call(900), true, 'refused');
  const second = turnInput({ runId: 'run_2', session });
  const next = engine.run(second.input);
  await settle();
  assert.equal(await call(901), true, 'refused while the next message waits');
  fake.complete('turn_1', 'interrupted');
  await untilSeen(() => fake.starts.length === 2, 'the next turn/start');
  await settle();
  fake.complete('turn_2', 'completed');
  assert.equal((await next).stop, 'done');
  assert.deepEqual(second.toolCalls, []);
  await engine.dispose();
});

test('the Stop is taken but the turn never ends: a new session for the next message, then the app-server restarts', async () => {
  const log: string[] = [];
  const { fake, engine, turn } = await stoppedEarly({ neverEnds: true }, { log: (message: string) => log.push(message) });
  const session = await released(turn);
  await renewed(fake, engine, session);
  mock.timers.tick(STOP_END_MS - 10_000 - STOP_WAIT_MS - 1);
  await settle();
  assert.deepEqual(log, [], 'too early');
  mock.timers.tick(1);
  await settle();
  assert.deepEqual(log, ['codex app-server restarts']);
  await goesOn(fake, engine, session); // no turn runs now, so the next one starts on a new process
  assert.equal(fake.processes.length, 2);
});

const CLEAN = 'thread/backgroundTerminals/clean', LEAVE = 'thread/unsubscribe';
const leaving = (fake: ReturnType<typeof appServer>) => fake.sent.filter((method) => method === CLEAN || method === LEAVE);

test('"Stop all work" reaches a thread that waits to leave: its commands end now, and again once its stopped turn is over', async () => {
  const { fake, engine, turn } = await stoppedEarly({ neverEnds: true });
  const session = await released(turn);
  const unloaded = engine.unload(turnInput().input.account, session.ref);
  await settle();
  assert.deepEqual(leaving(fake), [CLEAN], 'at the unload');
  await engine.stopBackground();
  await settle();
  assert.deepEqual(leaving(fake), [CLEAN, CLEAN], 'at the emergency stop');
  fake.complete('turn_1', 'interrupted');
  await unloaded;
  await settle();
  assert.deepEqual([leaving(fake).slice(2, 4), leaving(fake).filter((method) => method === LEAVE).length], [[CLEAN, LEAVE], 1]);
  await engine.dispose();
});
