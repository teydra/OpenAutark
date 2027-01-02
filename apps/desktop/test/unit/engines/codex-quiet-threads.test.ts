// A quiet Codex conversation leaves the app-server's memory and comes back with its next message (codex/quiet-threads.ts),
// through the real engine against a scripted app-server that answers as Codex 0.180.0 did when it was measured (27.12.2026).
// Owns: these assertions. Never starts a real binary; the clock is mocked, so no test waits.

import { mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine, type CodexEngineDeps } from '../../../src/runtime/engines/codex/engine.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, tick, turnInput, untilSeen, type FakeChild } from './fakes.ts';
import { VERIFIED_CODEX_AGENT } from './managed-fixture.ts';

const MINUTE = 60_000;
/** The wait a person's pause has to outlast; written out here, so a changed constant is a changed test. */
const QUIET = 5 * MINUTE;

interface Asked { msg: any; child: FakeChild; ok(result?: unknown): void; refuse(message: string): void }

const settle = async () => { for (let i = 0; i < 30; i++) await tick(); };

/** The engine over scripted app-servers, one per account, each counting its own threads. `first` may answer a request itself (true: it did). */
function codex(t: TestContext, first: (asked: Asked) => boolean = () => false, deps: Partial<CodexEngineDeps> = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => mock.timers.reset());
  const sent: any[] = [];
  const { spawn, calls } = fakeSpawn(({ child }) => {
    let threads = 0, turns = 0;
    child.onLine = (msg) => {
      if (!msg.method || msg.id === undefined) return;
      sent.push(msg);
      const asked: Asked = {
        msg, child, ok: (result = {}) => child.send({ id: msg.id, result }), refuse: (message) => child.send({ id: msg.id, error: { code: -32600, message } }),
      };
      if (first(asked)) return;
      switch (msg.method) {
        case 'initialize': asked.ok({ userAgent: VERIFIED_CODEX_AGENT }); break;
        case 'thread/start': asked.ok({ thread: { id: `thr_${++threads}` } }); break;
        case 'thread/fork': asked.ok({ thread: { id: `thr_fork_${++threads}`, forkedFromId: msg.params.threadId }, cwd: msg.params.cwd, model: 'gpt-test' }); break;
        case 'turn/start': { const id = `turn_${++turns}`; asked.ok({ turn: { id, status: 'inProgress' } }); completed(child, msg.params.threadId, id); break; }
        case 'thread/unsubscribe': asked.ok({ status: 'unsubscribed' }); break;
        default: asked.ok(); // thread/resume, thread/inject_items, turn/interrupt
      }
    };
  });
  const engine = new CodexEngine({
    supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir, ...deps,
  });
  const count = (method: string) => sent.filter((msg) => msg.method === method).length;
  const run = (patch: Record<string, unknown> = {}) => engine.run(turnInput(patch).input);
  const quiet = async (ms: number) => { mock.timers.tick(ms); await settle(); };
  return { engine, calls, sent, count, run, quiet, seen: (method: string, times = 1) => untilSeen(() => count(method) >= times, `${method} ${times}×`) };
}

function completed(child: FakeChild, threadId: string, id: string): void {
  child.send({ method: 'item/completed', params: { threadId, turnId: id, item: { id: `m_${id}`, type: 'agentMessage', text: 'ok' } } });
  child.send({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
}

test('a conversation quiet for five minutes leaves Codex\'s memory; its next message opens the same session again', async (t) => {
  const c = codex(t);
  const { session } = await c.run();
  await c.quiet(QUIET - 1);
  assert.equal(c.count('thread/unsubscribe'), 0, 'someone may still be reading the answer');
  const second = await c.run({ session });
  assert.equal(c.count('thread/resume'), 0, 'still in memory');
  await c.quiet(QUIET - 1);
  assert.equal(c.count('thread/unsubscribe'), 0, 'the second message started the time anew');
  await c.quiet(1);
  assert.deepEqual(c.sent.filter((msg) => msg.method === 'thread/unsubscribe').map((msg) => msg.params), [{ threadId: session!.ref }]);

  const third = await c.run({ session: second.session });
  assert.deepEqual([third.stop, third.error, third.session?.ref], ['done', undefined, session!.ref], 'the same conversation, not renewed');
  assert.deepEqual([c.count('thread/resume'), c.count('thread/start'), c.calls.length], [1, 1, 1]);
  assert.equal(c.sent.find((msg) => msg.method === 'thread/resume').params.excludeTurns, true, 'the reply need not copy the history');
  await c.quiet(QUIET);
  assert.equal(c.count('thread/unsubscribe'), 2, 'and it leaves again');
});

test('a message that comes while its conversation is leaving waits until it has left', async (t) => {
  let leaving: Asked | undefined;
  const c = codex(t, (asked) => asked.msg.method === 'thread/unsubscribe' && !!(leaving = asked));
  const { session } = await c.run();
  await c.quiet(QUIET);
  assert.ok(leaving);
  const next = c.run({ session });
  await settle();
  assert.equal(c.count('thread/resume'), 0);
  leaving.ok({ status: 'unsubscribed' });
  assert.equal((await next).stop, 'done');
  assert.equal(c.count('thread/resume'), 1);
});

test('short of memory: what was quiet for a minute goes at once and is counted, what works or just answered stays', async (t) => {
  let working: Asked | undefined;
  const c = codex(t, (asked) => {
    if (asked.msg.method !== 'turn/start' || !JSON.stringify(asked.msg.params.input).includes('long work')) return false;
    asked.ok({ turn: { id: 'turn_long', status: 'inProgress' } });
    return !!(working = asked);
  });
  const quiet = await c.run();
  const other = account({ id: 'acc_other' }); // its app-server names its first thread thr_1 too
  const long = c.run({ runId: 'run_long', account: other, input: [{ type: 'text', text: 'long work' }] });
  await untilSeen(() => !!working, 'the long turn');
  await c.quiet(MINUTE);
  const fresh = await c.run({ runId: 'run_2' });
  assert.notEqual(fresh.session!.ref, quiet.session!.ref);
  assert.equal(await c.engine.releaseIdle!(), 1);
  assert.equal(await c.engine.releaseIdle!(), 0, 'nothing twice');
  await settle();
  assert.deepEqual(c.sent.filter((msg) => msg.method === 'thread/unsubscribe').map((msg) => msg.params.threadId), [quiet.session!.ref]);

  await c.quiet(3 * QUIET);
  assert.equal(c.count('thread/unsubscribe'), 2, 'the second one by itself; the long turn still works');
  completed(working!.child, working!.msg.params.threadId, 'turn_long');
  assert.equal((await long).stop, 'done');
  await c.quiet(QUIET);
  assert.equal(c.count('thread/unsubscribe'), 3);
});

test('a call\'s kept thread and a fork nobody ran yet stay: the one cannot be opened again, the other has its owner', async (t) => {
  const c = codex(t);
  const call = await c.engine.keepOpen({ account: account(), model: 'gpt-test', cwd: '/work', system: { stable: 'VOICE', volatile: '' } } as Parameters<CodexEngine['keepOpen']>[0]);
  assert.equal((await c.run({ session: call, keep: true, tools: [] })).stop, 'done');
  const { session } = await c.run({ runId: 'run_2' });
  const fork = await c.engine.fork({ runId: 'run_w1', agentId: 'ag_1', account: account(), parentRef: session!.ref, cwd: '/work', model: 'gpt-test' });
  await c.quiet(3 * QUIET);
  assert.deepEqual(c.sent.filter((msg) => msg.method === 'thread/unsubscribe').map((msg) => msg.params.threadId), [session!.ref]);
  assert.equal(await c.engine.releaseIdle!(), 0);
  assert.equal((await c.run({ runId: 'run_w1', session: fork })).stop, 'done');
  await c.quiet(QUIET);
  assert.equal(c.sent.at(-1).params.threadId, fork.ref, 'after its first turn it is a conversation like any other');
});
