// A quiet Codex conversation leaves the app-server's memory and comes back with its next message (codex/quiet-threads.ts),
// through the real engine against a scripted app-server that answers as Codex 0.180.0 did when it was measured (27.12.2026).
// Owns: these assertions. Never starts a real binary; the clock is mocked, so no test waits.

import { mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { CodexEngine, type CodexEngineDeps } from '../../../src/runtime/engines/codex/engine.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, tick, turnInput, untilSeen, type FakeChild } from './fakes.ts';
import { VERIFIED_CODEX_AGENT, codexHome, managedStore } from './managed-fixture.ts';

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

test('after quiet the folder stays known: a fork inherits it and a turn elsewhere renews before sending anything', async (t) => {
  const c = codex(t);
  const { session } = await c.run({ cwd: '/task/worktree' });
  await c.quiet(QUIET);
  assert.equal(c.count('thread/unsubscribe'), 1);
  await c.engine.fork({ account: account(), runId: 'part', agentId: 'ag_1', parentRef: session!.ref });
  assert.equal(c.sent.find((msg) => msg.method === 'thread/fork').params.cwd, '/task/worktree');
  const moved = await c.run({ session, cwd: '/task' });
  assert.equal(moved.error?.details?.folder, true);
  assert.deepEqual([c.count('thread/resume'), c.count('turn/start')], [0, 1]);
  assert.equal((await c.run({ session, cwd: '/task/worktree' })).stop, 'done');
});

test('memory relief counts only confirmed unsubscribes; only a refusal is retried, on the same connection', async (t) => {
  let n = 0;
  const c = codex(t, (asked) => {
    if (asked.msg.method !== 'thread/unsubscribe') return false;
    switch (++n) {
      case 1: asked.refuse('busy'); return true;
      case 2: asked.ok({ status: 'notSubscribed' }); return true;
      default: return false;
    }
  });
  const first = await c.run();
  await c.run();
  await c.run();
  await c.quiet(MINUTE);
  assert.equal(await c.engine.releaseIdle!(), 1);
  assert.equal(n, 3);
  assert.equal(await c.engine.releaseIdle!(), 0, 'not a tight loop');
  await c.quiet(MINUTE);
  assert.equal(await c.engine.releaseIdle!(), 1);
  assert.equal(n, 4);
  assert.equal(c.sent.at(-1).params.threadId, first.session!.ref);
  await c.quiet(QUIET);
  assert.equal(n, 4);
});

for (const when of ['before', 'after']) {
  test(`a split released ${when} Codex refuses to let it go is still retried, once`, async (t) => {
    let leaving: Asked | undefined;
    const c = codex(t, (asked) => asked.msg.method === 'thread/unsubscribe' && !leaving && !!(leaving = asked));
    const { session } = await c.run();
    await c.quiet(MINUTE);
    const relief = c.engine.releaseIdle!();
    await untilSeen(() => !!leaving, 'sent');
    if (when === 'before') await c.engine.unload(account(), session!.ref);
    leaving!.refuse('busy');
    assert.equal(await relief, 0);
    if (when === 'after') await c.engine.unload(account(), session!.ref);
    await c.quiet(QUIET);
    assert.equal(c.count('thread/unsubscribe'), 2, 'a refusal did not leave the split loaded for good');
    await c.quiet(MINUTE);
    assert.equal(await c.engine.releaseIdle!(), 0, 'the retry was accepted');
  });
}

test('no answer: the next turn resumes anyway; other conversations make progress and an old retry cannot interrupt', async (t) => {
  let pending: Asked | undefined;
  const c = codex(t, (asked) => asked.msg.method === 'thread/unsubscribe' && !pending && !!(pending = asked));
  const { session } = await c.run();
  await c.quiet(MINUTE);
  const relief = c.engine.releaseIdle!();
  await untilSeen(() => !!pending, 'sent');
  const next = c.run({ session });
  assert.equal((await c.run({ runId: 'other' })).stop, 'done');
  assert.equal(c.count('thread/resume'), 0);
  await c.quiet(10_000);
  assert.equal(await relief, 0);
  assert.equal((await next).stop, 'done');
  assert.equal(c.count('thread/resume'), 1);
  await c.quiet(MINUTE);
  pending!.refuse('late');
  assert.equal(await c.engine.releaseIdle!(), 2);
  assert.equal(c.count('thread/unsubscribe'), 3);
  await c.quiet(QUIET);
  assert.equal(c.count('thread/unsubscribe'), 3, 'no stale timer');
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

test('a stopped turn Codex has not ended yet keeps its conversation in memory', async (t) => {
  let working: Asked | undefined;
  const c = codex(t, (asked) => {
    if (asked.msg.method !== 'turn/start') return false;
    asked.ok({ turn: { id: 'turn_1', status: 'inProgress' } });
    return !!(working = asked);
  });
  const stop = new AbortController();
  const run = c.run({ signal: stop.signal });
  await untilSeen(() => !!working, 'the turn');
  stop.abort();
  await c.quiet(10_000); // turn.ts: after 10 s the executor returns even without confirmation from Codex
  assert.equal((await run).stop, 'interrupted');
  await c.quiet(2 * MINUTE);
  assert.equal(await c.engine.releaseIdle!(), 0, 'an unsubscribed thread tells no end of its turn');
  completed(working!.child, 'thr_1', 'turn_1');
  await c.quiet(MINUTE);
  assert.equal(await c.engine.releaseIdle!(), 1);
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

const CLOSING = (id: string) => `thread ${id} is closing; retry thread/resume after the thread is closed`;

test('Codex is just closing the conversation: its next message asks again and goes on in the same session', async (t) => {
  let closing = 2;
  const c = codex(t, (asked) => {
    if (asked.msg.method !== 'thread/resume' || !closing) return false;
    closing--;
    asked.refuse(CLOSING(asked.msg.params.threadId));
    return true;
  });
  const { session } = await c.run();
  await c.quiet(QUIET);
  const next = c.run({ session });
  await c.seen('thread/resume');
  await c.quiet(10);
  await c.quiet(20);
  const result = await next;
  assert.deepEqual([result.stop, result.error, result.session?.ref], ['done', undefined, session!.ref]);
  assert.equal(c.count('thread/resume'), 3);
});

test('a conversation that never finishes closing is renewed after half a minute, and a Stop ends the asking', async (t) => {
  const c = codex(t, (asked) => {
    if (asked.msg.method !== 'thread/resume') return false;
    asked.refuse(CLOSING(asked.msg.params.threadId));
    return true;
  });
  const { session } = await c.run();
  await c.quiet(QUIET);
  const stop = new AbortController();
  const stopped = c.run({ session, signal: stop.signal });
  await c.seen('thread/resume');
  stop.abort();
  assert.equal((await stopped).stop, 'interrupted');
  await c.quiet(MINUTE);
  assert.equal(c.count('thread/resume'), 1);

  let ended = false;
  const next = c.run({ session }).finally(() => { ended = true; });
  await c.seen('thread/resume', 2);
  let waited = 0;
  for (; !ended && waited < 2 * MINUTE; waited += 500) await c.quiet(500);
  const { stop: how, error } = await next;
  assert.deepEqual([how, error?.details?.rebase], ['error', true]);
  assert.ok(waited >= 25_000 && waited <= 40_000, `${waited} ms`);
});

test('a message stopped while Codex was still opening its conversation: that one leaves again too, and a restart can go on from it', async (t) => {
  const home = codexHome([]);
  const { store } = managedStore();
  t.after(() => home.cleanup());
  const wrote = (id: string, what: string) => home.append(id, JSON.stringify({ type: 'event_msg', payload: { what } }));
  let opening: Asked | undefined;
  const c = codex(t, (asked) => {
    const { method, params } = asked.msg;
    if (method === 'thread/start') wrote('thr_1', 'session_meta');
    if (method === 'turn/start') wrote(params.threadId, 'turn');
    return method === 'thread/resume' && !!(opening = asked);
  }, { managed: store, env: { CODEX_HOME: home.dir } });
  const settled = () => (c.engine as unknown as { trust: { settled(): Promise<void> } }).trust.settled();
  const sealed = async () => {
    await settle(); // process the resume answer first
    // The seal waits 300 ms BETWEEN real filesystem reads, not from the end of the turn.
    const clock = setInterval(() => mock.timers.tick(300), 5);
    try { await settled(); } finally { clearInterval(clock); }
  };

  const { session } = await c.run();
  await sealed();
  await c.quiet(QUIET);
  assert.equal(c.count('thread/unsubscribe'), 1);
  const stop = new AbortController();
  const stopped = c.run({ session, signal: stop.signal });
  await untilSeen(() => !!opening, 'the open');
  stop.abort();
  assert.equal((await stopped).stop, 'interrupted');
  const before = statSync(home.file('thr_1')).size;
  wrote('thr_1', 'session_configured'); // opening a thread writes to its file
  assert.ok(statSync(home.file('thr_1')).size > before);
  opening!.ok({ thread: { id: 'thr_1' } });
  await sealed();
  await c.quiet(QUIET);
  assert.equal(c.count('thread/unsubscribe'), 2, 'nobody waits for it any more, so it does not stay for good');

  const restarted = new CodexEngine({
    supervisor: testSupervisor(fakeSpawn().spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', managed: store, env: { CODEX_HOME: home.dir },
  });
  assert.equal(await restarted.managedResume(account(), 'thr_1'), true, 'its mark is of the file as it stands now');
});

test('a late resume cannot undo a later failed write: only that conversation waits for the answer', async (t) => {
  let opening: Asked | undefined, injecting: Asked | undefined;
  const c = codex(t, (asked) => {
    if (asked.msg.method === 'thread/resume' && !opening) return !!(opening = asked);
    return asked.msg.method === 'thread/inject_items' && !!(injecting = asked);
  });
  const { session } = await c.run();
  await c.quiet(QUIET);
  const stop = new AbortController();
  const first = c.run({ session, signal: stop.signal });
  await untilSeen(() => !!opening, 'opening');
  stop.abort();
  assert.equal((await first).stop, 'interrupted');
  const again = new AbortController();
  const next = c.run({ session, signal: again.signal, system: { stable: 'S', volatile: '', standing: 'new' } });
  await settle();
  assert.deepEqual([c.count('thread/resume'), c.count('thread/inject_items')], [1, 0]);
  opening!.ok();
  await untilSeen(() => !!injecting, 'the write');
  again.abort();
  assert.equal((await next).stop, 'interrupted');
  injecting!.ok();
  await settle();
  assert.equal(await c.engine.managedResume(account(), session!.ref), false, 'the lost write left no resume mark');
});

test('a stopped resume with no answer: only after five minutes does its server restart', async (t) => {
  const log: string[] = [];
  const c = codex(t, (asked) => asked.msg.method === 'thread/resume', { log: (msg) => log.push(msg) });
  const { session } = await c.run();
  await c.quiet(MINUTE);
  assert.equal(await c.engine.releaseIdle!(), 1);
  const stop = new AbortController();
  const turn = c.run({ session, signal: stop.signal });
  await c.seen('thread/resume');
  stop.abort();
  assert.equal((await turn).stop, 'interrupted');
  await c.quiet(5 * MINUTE - 1);
  assert.deepEqual(log, []);
  await c.quiet(1);
  assert.deepEqual(log, ['codex app-server restarts']);
  assert.equal((await c.run()).stop, 'done');
  assert.equal(c.calls.length, 2);
});

test('nothing is asked of an app-server that has ended, and none is started for it', async (t) => {
  const c = codex(t);
  await c.run();
  c.calls[0]!.child.exit(0);
  await settle();
  assert.equal(await c.engine.releaseIdle!(), 0);
  await c.quiet(2 * QUIET);
  await c.run({ runId: 'run_2' });
  assert.equal(c.calls.length, 2, 'only the new message starts one');
  await c.engine.dispose();
  await c.quiet(2 * QUIET);
  assert.equal(c.count('thread/unsubscribe'), 0);
});
