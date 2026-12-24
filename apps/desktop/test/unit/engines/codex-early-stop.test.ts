// A Stop right after a Codex turn's start ends the turn in Codex too (engines/codex/interrupt.ts). Codex 0.180.0 answers
// turn/start before the turn is active and refuses turn/interrupt until then, so the Stop is asked again. The thread is free only
// when turn/completed came for the stopped turn or the connection closed: until then nothing else is sent on it, the next message
// gets a new session after STOP_WAIT_MS, and STOP_END_MS after the Stop the app-server restarts.
// Owns: these assertions only. Never: a real Codex (scripted app-server over fakes.ts, mock timers).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { ASKS_MAX, STOP_END_MS, STOP_WAIT_MS, followTurn, holdThread, stoppedTurn, threadFree } from '../../../src/runtime/engines/codex/interrupt.ts';
import { RpcClient } from '../../../src/runtime/engines/codex/rpc.ts';
import { RECYCLE_GRACE_MS } from '../../../src/runtime/engines/codex/server.ts';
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

test('refused because the turn is not active yet: asked again after a moment, and Codex ends the turn', async () => {
  const { fake, engine, turn } = await stoppedEarly();
  fake.activate('turn_1', false); // nothing tells us: the pace alone asks again
  mock.timers.tick(PACE.stop.first);
  await settle();
  assert.deepEqual([fake.asked.length, fake.running.size], [2, 0], 'the turn runs on in Codex');
  assert.equal((await turn).stop, 'interrupted');
  mock.timers.tick(60_000);
  await settle();
  assert.equal(fake.asked.length, 2, 'accepted: no further ask');
  await engine.dispose();
});

test('the turn\'s turn/started asks again at once, without waiting for the pace', async () => {
  const { fake, engine, turn } = await stoppedEarly();
  fake.activate('turn_1');
  await settle();
  assert.deepEqual([fake.asked.length, fake.running.size], [2, 0]);
  assert.equal((await turn).stop, 'interrupted');
  await engine.dispose();
});

test('refused because the turn ended by itself: its turn/completed ends the asking', async () => {
  const { fake, engine, turn } = await stoppedEarly();
  fake.complete('turn_1', 'completed');
  await turn;
  mock.timers.tick(60_000);
  await settle();
  assert.equal(fake.asked.length, 1);
  await engine.dispose();
});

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

test('the next message on the thread starts once the stopped turn is over, and no ask reaches its turn', async () => {
  const { fake, engine, next } = await nextMessage();
  fake.answerStart(1);
  await untilSeen(() => fake.asked.length === 1, 'the first ask');
  await settle();
  assert.equal(fake.starts.length, 1, 'refused: the stopped turn still runs');
  fake.activate('turn_1');
  await untilSeen(() => fake.starts.length === 2, 'the next turn/start');
  fake.answerStart(2);
  await settle();
  fake.activate('turn_2');
  mock.timers.tick(60_000);
  await settle();
  assert.deepEqual([fake.asked, [...fake.running]], [['turn_1', 'turn_1'], ['turn_2']]);
  fake.complete('turn_2', 'completed');
  assert.equal((await next).stop, 'done');
  await engine.dispose();
});

test('a turn over in the same breath as its late answer is not asked about, and the next message starts at once', async () => {
  const { fake, engine, next } = await nextMessage();
  fake.answerStart(1);
  fake.complete('turn_1', 'failed');
  await untilSeen(() => fake.starts.length === 2, 'the next turn/start');
  assert.deepEqual(fake.asked, []);
  fake.answerStart(2);
  await settle();
  fake.complete('turn_2', 'completed');
  assert.equal((await next).stop, 'done');
  await engine.dispose();
});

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

test('nothing of the next message is sent before the stopped turn is over: no unsubscribe, no resume, no standing text', async () => {
  let mode = 'trust';
  const { fake, engine, turn } = await stoppedEarly({ neverEnds: true }, { security: () => ({ current: () => ({ mode }) }) });
  const session = await released(turn);
  const from = fake.sent.length;
  mode = 'other'; // another mode: the thread leaves memory and is resumed
  const next = engine.run(turnInput({ runId: 'run_2', session, system: { stable: 'STABLE', volatile: 'VOLATILE', standing: 'NEWS' } }).input);
  await settle();
  assert.deepEqual(fake.sent.slice(from), []);
  fake.complete('turn_1', 'interrupted');
  await untilSeen(() => fake.starts.length === 2, 'the next turn/start');
  assert.deepEqual(fake.sent.slice(from), ['thread/unsubscribe', 'thread/resume', 'thread/inject_items', 'turn/start']);
  await settle();
  fake.complete('turn_2', 'completed');
  assert.equal((await next).stop, 'done');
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

for (const refusal of ['no active turn to interrupt', 'the thread is busy']) {
  test(`refused for ever ("${refusal}"): asked ASKS_MAX times, and only the turn's turn/completed frees the thread`, async () => {
    const { fake, engine, turn } = await stoppedEarly({ refusal });
    const session = await released(turn);
    for (let i = 0; i < ASKS_MAX + 20; i++) { mock.timers.tick(PACE.stop.max); await settle(); }
    assert.equal(fake.asked.length, ASKS_MAX);
    await renewed(fake, engine, session);
    fake.complete('turn_1', 'completed');
    await settle();
    await goesOn(fake, engine, session);
    assert.equal(fake.processes.length, 1);
  });
}

test('turn/start never answered after a Stop: a new session, the restart, and nothing left on the closed connection', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer({ holdStart: true });
  const engine = engineOf(fake);
  const stop = new AbortController();
  const turn = engine.run(turnInput({ signal: stop.signal }).input);
  await untilSeen(() => fake.starts.length === 1, 'turn/start');
  const rpc = (engine as any).servers.get('acc_test').current;
  stop.abort();
  const { session } = await turn;
  await renewed(fake, engine, session);
  assert.deepEqual([rpc.listeners.size, rpc.calls.size], [2, 1], 'the server\'s listener and the stopped turn\'s; the open turn/start');
  mock.timers.tick(STOP_END_MS - STOP_WAIT_MS);
  mock.timers.tick(RECYCLE_GRACE_MS);
  await settle();
  assert.deepEqual([rpc.isClosed, rpc.listeners.size, rpc.calls.size, stoppedTurn(rpc, 'thr_1')], [true, 1, 0, undefined]);
  await engine.dispose();
});

const CLEAN = 'thread/backgroundTerminals/clean', LEAVE = 'thread/unsubscribe';
const leaving = (fake: ReturnType<typeof appServer>) => fake.sent.filter((method) => method === CLEAN || method === LEAVE);

/** A turn whose turn/start Codex has not answered yet; `stop` stops it. */
async function pendingStart() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer({ holdStart: true });
  const engine = engineOf(fake);
  const stop = new AbortController();
  const { input } = turnInput({ signal: stop.signal });
  const turn = engine.run(input);
  await untilSeen(() => fake.starts.length === 1, 'turn/start');
  return { fake, engine, turn, account: input.account, stop: () => stop.abort() };
}

test('stopped before turn/start answered and unloaded in the same moment: the thread leaves only once the late turn is over', async () => {
  const { fake, engine, turn, account, stop } = await pendingStart();
  stop();
  const unloaded = engine.unload(account, 'thr_1');
  await turn;
  await settle();
  assert.deepEqual(leaving(fake), [CLEAN], 'its commands end at once; unsubscribed now, Codex would tell no end');
  fake.answerStart(1);
  await untilSeen(() => fake.asked.length === 1, 'the first ask');
  fake.activate('turn_1');
  await unloaded;
  assert.deepEqual([fake.running.size, leaving(fake)], [0, [CLEAN, CLEAN, LEAVE]], 'cleaned again: the turn could start a command until its end');
  await engine.dispose();
});

test('stopped before turn/start answered and the engine disposed in the same moment: no rejection is left over', async () => {
  const lost: unknown[] = [];
  const note = (error: unknown) => { lost.push(error); };
  const others = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', note);
  try {
    const { engine, turn, stop } = await pendingStart();
    stop();
    await engine.dispose();
    assert.equal((await turn).stop, 'interrupted');
    await settle();
    assert.deepEqual(lost, []);
  } finally {
    process.off('unhandledRejection', note);
    for (const other of others) process.on('unhandledRejection', other);
  }
});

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

test('"Stop all work" also ends what a stopped turn starts until it is over; its thread stays loaded', async () => {
  const { fake, engine, turn } = await stoppedEarly({ neverEnds: true });
  const session = await released(turn);
  await engine.stopBackground();
  assert.deepEqual(leaving(fake), [CLEAN]);
  fake.complete('turn_1', 'interrupted');
  await settle();
  assert.deepEqual(leaving(fake), [CLEAN, CLEAN]);
  await goesOn(fake, engine, session);
  assert.equal(leaving(fake).length, 2, 'nothing of the next turn is ended');
});

for (const first of ['unload', 'message']) test(`a message on a thread that is just leaving waits until it has left, then resumes it (${first} first)`, async () => {
  const options = { neverEnds: true, holdClean: false };
  const { fake, engine, turn } = await stoppedEarly(options);
  const session = await released(turn);
  const leave = () => engine.unload(turnInput().input.account, session.ref);
  let unloaded = first === 'unload' ? leave() : undefined;
  const next = engine.run(turnInput({ runId: 'run_3', session }).input);
  await settle();
  unloaded ??= leave(); // the message waits already
  await settle();
  options.holdClean = true;
  fake.complete('turn_1', 'interrupted');
  await settle();
  assert.deepEqual([fake.cleans.length, fake.sent.at(-1)], [1, CLEAN], 'the turn is over, the thread still leaving: nothing of the message is sent');
  fake.cleans[0]!();
  await unloaded;
  await untilSeen(() => fake.starts.length === 2, 'the next turn/start');
  assert.deepEqual(fake.sent.slice(-3), [LEAVE, 'thread/resume', 'turn/start'], 'unsubscribed after its resume, the turn would tell nothing');
  await settle();
  fake.complete('turn_2', 'completed');
  assert.equal((await next).stop, 'done');
  await engine.dispose();
});

test('a thread held anew while a message waits: the wait goes on, but never past STOP_WAIT_MS in all', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const rpc = {}, signal = new AbortController().signal;
  let release = () => {};
  void holdThread(rpc, 'thr_1', new Promise<void>((done) => { release = done; }));
  const seen: boolean[] = [];
  void threadFree(rpc, 'thr_1', signal).then((free) => seen.push(free));
  void holdThread(rpc, 'thr_1', new Promise(() => {}));
  mock.timers.tick(STOP_WAIT_MS - 1);
  release();
  await settle();
  assert.deepEqual(seen, []);
  mock.timers.tick(1);
  await settle();
  assert.deepEqual(seen, [false]);
});

test('turn/started after the last ask: asked once more, and Codex ends the turn', async () => {
  const options: Parameters<typeof appServer>[0] = { refusal: 'no active turn to interrupt' };
  const { fake, engine, turn } = await stoppedEarly(options);
  await released(turn);
  for (let i = 0; i < ASKS_MAX + 20; i++) { mock.timers.tick(PACE.stop.max); await settle(); }
  assert.equal(fake.asked.length, ASKS_MAX);
  delete options.refusal;
  fake.activate('turn_1');
  await settle();
  assert.deepEqual([fake.asked.length, fake.running.size], [ASKS_MAX + 1, 0]);
  await engine.dispose();
});

test('turn/started while an ask is under way: that ask refused, the next goes out at once', async () => {
  const child = new FakeChild();
  const rpc = new RpcClient(child as any);
  const started = () => child.send({ method: 'turn/started', params: { threadId: 'thr_1', turn: { id: 'turn_1' } } });
  followTurn({ recycle: () => assert.fail('restarted') }, rpc, 'thr_1').stop('turn_1');
  started();
  await settle();
  assert.equal(child.lines.length, 1);
  child.send({ id: (child.lines[0] as any).id, error: { code: -32600, message: 'no active turn to interrupt' } });
  await settle();
  assert.equal(child.lines.length, 2);
  rpc.close();
});

test('no ask once the connection has closed', async () => {
  const { fake, engine, turn } = await stoppedEarly();
  fake.child().exit(1);
  await turn;
  mock.timers.tick(60_000);
  await settle();
  assert.equal(fake.asked.length, 1);
  await engine.dispose();
});

test('a stopped helper turn\'s thread leaves the app-server only once the turn is over', async () => {
  const { fake, engine, turn } = await stoppedEarly({ neverEnds: true }, {}, { tools: [] });
  await released(turn);
  await settle();
  assert.equal(fake.sent.includes('thread/unsubscribe'), false, 'Codex tells an unsubscribed thread no end');
  fake.complete('turn_1', 'interrupted');
  await untilSeen(() => fake.sent.includes('thread/unsubscribe'), 'the thread leaves');
  await engine.dispose();
});

test('a turn over before its Stop is not asked about and holds nothing; another thread\'s end does not count', async () => {
  const child = new FakeChild();
  const rpc = new RpcClient(child as any);
  const server = { recycle: () => assert.fail('restarted') };
  const completed = async (threadId: string, id: string) => { child.send({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } }); await settle(); };
  const over = followTurn(server, rpc, 'thr_1');
  await completed('thr_1', 'turn_1');
  over.stop('turn_1');
  await settle();
  assert.deepEqual([child.lines.length, stoppedTurn(rpc, 'thr_1')], [0, undefined]);
  const runs = followTurn(server, rpc, 'thr_1');
  await completed('thr_2', 'turn_2');
  runs.stop('turn_2');
  await settle();
  assert.deepEqual([child.lines.length, stoppedTurn(rpc, 'thr_1') !== undefined], [1, true]);
  rpc.close();
  await settle();
  assert.equal(stoppedTurn(rpc, 'thr_1'), undefined);
});
