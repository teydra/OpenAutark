// A Stop right after a Codex turn's start ends the turn in Codex too (engines/codex/interrupt.ts). Codex 0.180.0 answers
// turn/start before the turn is active and refuses turn/interrupt until then; the Stop is asked again until Codex takes it, the
// turn is over, the connection closes or ASKS_MAX is reached – from a running turn and from one stopped before turn/start answered.
// Owns: these assertions only. Never: a real Codex (scripted app-server over fakes.ts, mock timers).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { ASKS_MAX } from '../../../src/runtime/engines/codex/interrupt.ts';
import { PACE } from '../../../src/shared/flow/again.ts';
import { fakeFinder, fakeSpawn, testSupervisor, tick, turnInput, untilSeen, type FakeChild } from './fakes.ts';

afterEach(() => mock.timers.reset());

/** An app-server like codex 0.180.0: a turn is `active` only when the test says so, and an interrupt counts only for the active turn. */
function appServer(options: { holdStart?: boolean } = {}) {
  const asked: string[] = [];
  const starts: any[] = [];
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
    child.onLine = (msg) => {
      if (!msg.method || msg.id === undefined) return;
      const ok = (result: unknown) => child.send({ id: msg.id, result });
      const refuse = (message: string) => child.send({ id: msg.id, error: { code: -32600, message } });
      switch (msg.method) {
        case 'initialize': return ok({ userAgent: 'fake' });
        case 'thread/start': return ok({ thread: { id: 'thr_1' } });
        case 'thread/resume': return ok({ thread: { id: msg.params.threadId } });
        case 'turn/start': starts.push(msg); if (!options.holdStart) answerStart(starts.length); return;
        case 'turn/interrupt':
          asked.push(msg.params.turnId);
          if (!active) return refuse('no active turn to interrupt');
          if (active !== msg.params.turnId) return refuse(`expected active turn id ${msg.params.turnId} but found ${active}`);
          ok({});
          return complete(active, 'interrupted');
        default: refuse('nope');
      }
    };
  });
  return {
    spawn, asked, starts, running, answerStart, complete, child: () => child,
    activate: (id: string, tell = true) => { active = id; if (tell) child.send({ method: 'turn/started', params: { threadId: 'thr_1', turn: { id, status: 'inProgress' } } }); },
  };
}

const engineOf = (fake: ReturnType<typeof appServer>) => new CodexEngine({ supervisor: testSupervisor(fake.spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', realpath: async (dir) => dir });
const settle = async () => { for (let i = 0; i < 30; i++) await tick(); };

/** A turn stopped once Codex answered turn/start and before the turn is active; the first ask is refused. */
async function stoppedEarly() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const fake = appServer();
  const engine = engineOf(fake);
  const stop = new AbortController();
  const turn = engine.run(turnInput({ signal: stop.signal }).input);
  await untilSeen(() => fake.running.has('turn_1'), 'turn/start answered');
  await settle();
  stop.abort();
  await untilSeen(() => fake.asked.length > 0, 'the first ask');
  await settle();
  assert.deepEqual(fake.asked, ['turn_1'], 'asked once and refused');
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

test('a Codex that never takes the Stop is asked ASKS_MAX times, and not once its connection has closed', async () => {
  const { fake, engine, turn } = await stoppedEarly();
  for (let i = 0; i < ASKS_MAX + 20; i++) { mock.timers.tick(PACE.stop.max); await settle(); }
  assert.equal(fake.asked.length, ASKS_MAX);
  assert.equal((await turn).stop, 'interrupted');
  await engine.dispose();
  mock.timers.reset();

  const closed = await stoppedEarly();
  closed.fake.child().exit(1);
  await closed.turn;
  mock.timers.tick(60_000);
  await settle();
  assert.equal(closed.fake.asked.length, 1);
  await closed.engine.dispose();
});
