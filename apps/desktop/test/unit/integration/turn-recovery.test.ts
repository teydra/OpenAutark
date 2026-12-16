import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { agent } from '../chat/harness.ts';
import { tempDir } from '../store/helpers.ts';
import { boot } from './world.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { RELEASE_MS } from '../../../src/runtime/agents/dispatch-settle.ts';
import { STALL_IDLE_MS } from '../../../src/runtime/agents/stall-watch.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

function world(db?: Db) {
  const w = boot({ db, agents: [agent('ag_tom', 'Tom')], brain: async () => ({ hang: true }) });
  w.services.catalog.list = () => { throw new Error('test router does not use catalog'); };
  const settings = w.services.settings.get();
  w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } });
  return w;
}

function ask(w: ReturnType<typeof world>) {
  const chat = w.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  w.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Finish the report.' });
}

test('power cut mid-turn: reopen the file, pick up the original work exactly once', async t => {
  const tmp = tempDir();
  const file = join(tmp.dir, 'restart.sqlite');
  const db = new Db(file);
  migrate(db);
  const first = world(db);
  first.start();
  ask(first);
  await first.settle(12);
  assert.equal(first.turns.length, 1);
  const id = first.turns[0]!.runId;
  assert.equal(first.runs.get(id)?.status, 'running');
  first.crash();
  db.close();

  const next = world(new Db(file));
  t.after(() => { next.crash(); next.db.close(); tmp.cleanup(); });
  next.start();
  await next.settle(12);
  assert.equal(next.runs.get(id)?.status, 'interrupted');
  assert.equal(next.turns.length, 1);
  assert.deepEqual(next.wakes.list('ag_tom').map(w => w.attempts), [2], 'no extra recovery wake');
  assert.match(next.turns[0]!.input, /I check what it already did/);
  await next.dispatcher.interrupt('ag_tom');
  assert.deepEqual(next.wakes.list('ag_tom'), []);
});

test('a failed turn without an outage or tool effect gets one retry, never a loop', async t => {
  const w = world();
  t.after(() => { w.crash(); w.db.close(); });
  let calls = 0;
  w.engine.run = async () => { calls++; return { text: '', stop: 'error', error: { code: 'conflict', message: 'Session busy.' } }; };
  w.start();
  ask(w);
  await w.settle();
  assert.equal(calls, 1);
  assert.deepEqual(w.wakes.list('ag_tom').map(row => row.dueAt), [w.clock.now() + 60_000]);
  await w.step();
  assert.equal(calls, 2);
  assert.deepEqual(w.wakes.list('ag_tom'), []);
});

for (const stop of [false, true]) test('an ignored stall abort has one deadline' + (stop ? ', even when Stop follows' : ''), async t => {
  const w = world();
  t.after(() => { w.crash(); w.db.close(); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const advance = (ms: number) => { w.clock.advance(ms); t.mock.timers.tick(ms); };
  let signal!: AbortSignal;
  w.engine.run = input => { signal = input.signal; return new Promise(() => {}); };
  w.start();
  ask(w);
  await w.settle(12);
  assert.equal(signal.aborted, false);
  advance(STALL_IDLE_MS);
  assert.equal(signal.aborted, true);
  advance(RELEASE_MS / 2);
  if (stop) void w.dispatcher.interrupt('ag_tom');
  advance(RELEASE_MS / 2 - 1);
  await w.settle(8);
  assert.equal(w.dispatcher.activity().length, 1);
  advance(1);
  await w.settle(16);
  assert.equal(w.dispatcher.activity().length, 0);
  assert.deepEqual(w.wakes.list('ag_tom').map(row => row.dueAt), stop ? [] : [w.clock.now() + 60_000]);
});

test('power cut after Stop but before the engine responds never resumes the stopped turn', async t => {
  const w = world();
  const tmp = tempDir();
  const file = join(tmp.dir, 'stopped.sqlite');
  w.start();
  ask(w);
  await w.settle(12);
  assert.equal(w.turns.length, 1);
  const stopped = w.dispatcher.interrupt('ag_tom');
  w.db.run('VACUUM INTO ?', [file]); // exact disk state before any more callbacks
  await stopped;
  w.crash();
  w.db.close();
  const next = world(new Db(file));
  t.after(() => { next.crash(); next.db.close(); tmp.cleanup(); });
  next.start();
  await next.settle(12);
  assert.deepEqual(next.turns, []);
  assert.deepEqual(next.wakes.list('ag_tom'), []);
});

test('a setup error or an unknown effect is never retried speculatively', async t => {
  for (const error of [{ code: 'conflict', message: 'Setup required.', details: { setup: true } }, { code: 'unknown_effect', message: 'Check the result.' }] as const) {
    const w = world();
    t.after(() => { w.crash(); w.db.close(); });
    let calls = 0;
    w.engine.run = async () => { calls++; return { text: '', stop: 'error', error }; };
    w.start();
    ask(w);
    await w.settle();
    assert.equal(calls, 1);
    assert.deepEqual(w.wakes.list('ag_tom'), []);
  }
});
