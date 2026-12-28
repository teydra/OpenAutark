// A plan's local home can change without a new account id (accounts/address-home.ts). Scripted Codex processes,
// each writing to the CODEX_HOME Autark gave it. Never opens a real home, login or session.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput, untilSeen } from './fakes.ts';
import { VERIFIED_CODEX_AGENT, codexHome, managedStore } from './managed-fixture.ts';

function movedPlan(t: TestContext) {
  const { db, store } = managedStore();
  const a = codexHome([]), b = codexHome([]);
  const old = account({ home: a.dir }), moved = { ...old, home: b.dir };
  const sources: (string | undefined)[] = [];
  const writes: string[] = [], deletes: string[] = [];
  let finish: (() => void) | undefined;
  const { spawn, calls } = fakeSpawn(({ child, options }) => {
    const home = options.env?.CODEX_HOME === a.dir ? a : b;
    assert.equal(options.env?.CODEX_HOME, home.dir);
    child.onLine = (msg) => {
      if (!msg.method || msg.id === undefined) return;
      const ok = (result: unknown) => child.send({ id: msg.id, result });
      switch (msg.method) {
        case 'initialize': return ok({ userAgent: VERIFIED_CODEX_AGENT });
        case 'thread/start': return ok({ thread: { id: 'thr_' + (writes.length + 1) } });
        case 'turn/start': {
          const threadId = msg.params.threadId;
          writes.push(home.dir);
          writeFileSync(home.file(threadId), 'synthetic\n');
          ok({ turn: { id: 'turn', status: 'inProgress' } });
          const done = () => child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn', status: 'completed' } } });
          if (writes.length === 1) finish = done;
          else done();
          return;
        }
        case 'thread/delete': deletes.push(home.dir); break;
      }
      ok({});
    };
  });
  const engine = new CodexEngine({
    supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd',
    onLimits: (_id, _limits, source) => sources.push(source.home),
    version: '0.2.0', realpath: async (dir) => dir, managed: store,
  });
  t.after(async () => { await engine.dispose(); db.close(); a.cleanup(); b.cleanup(); });
  const turn = turnInput({ account: old });
  const first = engine.run(turn.input);
  const mark = (ref: string) => store.transcript({ engine: 'codex', account: old.id, ref });
  return { a, b, old, moved, engine, first, calls, writes, deletes, sources, events: turn.events as { type: string }[], mark,
    started: () => untilSeen(() => !!finish, 'old turn'), finish: () => finish!() };
}

test('a plan moves: finish in the original home, write and seal the next session in the new one', async (t) => {
  const w = movedPlan(t);
  await w.started();
  assert.equal(w.engine.warm(w.moved), false);
  assert.equal(await w.engine.managedResume(w.moved, 'thr_1'), false);
  await assert.rejects(w.engine.fork({ account: w.moved, parentRef: 'thr_1', runId: 'part', agentId: 'ag' }), /managed-shell/);
  const second = await w.engine.run(turnInput({ account: w.moved, runId: 'new' }).input);
  const push = { method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 2000000000 } } } };
  for (const { child } of w.calls) child.send(push);
  w.finish();
  assert.deepEqual([(await w.first).stop, second.stop], ['done', 'done']);
  assert.equal(w.events.filter((e) => e.type === 'limits').length, 1, 'the old turn gets only its own server’s push');
  assert.deepEqual(w.sources, [w.a.dir, w.b.dir], 'account-wide pushes identify the home of the reporting server');
  assert.deepEqual(w.writes, [w.a.dir, w.b.dir]);
  await w.engine.dispose();
  assert.deepEqual([w.mark('thr_1'), w.mark('thr_2')], [w.a.file('thr_1'), w.b.file('thr_2')]);
});

test('sweep cannot count a rollout as missing in a new home while only the old server runs', async (t) => {
  const w = movedPlan(t);
  await w.started();
  const stale = { before: Date.now(), folders: ['/work'], free: () => true };
  assert.equal(await w.engine.deleteSession(w.moved, 'thr_1', stale), 'kept');
  assert.equal(w.calls.length, 1, 'no server start for a sweep');
  assert.deepEqual(w.deletes, []);
  w.finish();
  await w.first;
  assert.equal(await w.engine.managedResume(w.old, 'thr_1'), true);
});
