// 3.1.8: what a start reads. Every start read all of run_items (573 MB on one PC, 16 to 46 s with the window empty) to find the
// effects the last stop left open. Now an index holds only those (migration 157), and nothing else about them changed: a
// pending effect becomes unknown whichever run it is in, and nothing runs again.
// Owns: the query plans of the reconciliation and which effects it settles. Never: times.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recoverTurns } from '../../../src/runtime/agents/turn-wakes.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Journal, recordShutdownRuns } from '../../../src/runtime/runs/journal.ts';
import { RunItemRepo, RunRepo } from '../../../src/runtime/store/runs.ts';
import { laps } from '../../../src/runtime/system/laps.ts';
import type { Run, RunItem } from '../../../src/shared/model/runs.ts';
import { harness } from '../chat/harness.ts';

const T = 1_797_900_000_000;

function run(db: Db, id: string, status: Run['status']): void {
  new RunRepo(db).save({ id, agentId: 'ag_ida', trigger: 'message', status, startedAt: T, ...(status === 'running' ? {} : { endedAt: T }) });
}
let seq = 0;
function call(db: Db, runId: string, effectStatus: RunItem['effectStatus'], data: Record<string, unknown> = {}): string {
  const id = `ri_${++seq}`;
  new RunItemRepo(db).insert({ id, runId, seq, kind: 'tool_call', name: 'mail.send', data, effectStatus, createdAt: T });
  return id;
}
/** A start on `h`'s database, with every statement it ran. */
function start(h: ReturnType<typeof harness>, lap?: (name: string) => void) {
  const { db } = h;
  (h.services as { runs: RuntimeServices['runs'] }).runs = new Journal({ db, bus: h.bus, clock: h.clock }) as unknown as RuntimeServices['runs'];
  const ran = new Set<string>();
  const { all, get, run: write } = db;
  db.all = ((sql: string, params) => { ran.add(sql); return all.call(db, sql, params); }) as typeof db.all;
  db.get = ((sql: string, params) => { ran.add(sql); return get.call(db, sql, params); }) as typeof db.get;
  db.run = (sql, params) => { ran.add(sql); return write.call(db, sql, params); };
  try { return { ...recoverTurns(h.services, lap), ran: [...ran] }; } finally { Object.assign(db, { all, get, run: write }); }
}
const status = (db: Db, id: string) => new RunItemRepo(db).get(id)?.effectStatus;

test('a start after a crash reads no run item it has nothing to do with', () => {
  const h = harness();
  run(h.db, 'run_done', 'done');
  for (let n = 0; n < 20; n++) call(h.db, 'run_done', 'confirmed');
  run(h.db, 'run_cut', 'running');
  call(h.db, 'run_cut', 'pending');
  const { runs, ran } = start(h);
  assert.deepEqual([runs.interrupted, runs.unknownEffects], [1, 1]);
  const items = ran.filter((sql) => sql.includes('run_items'));
  assert.ok(items.length >= 3, 'the open effects are read and marked, and the engine\'s own calls looked at');
  for (const sql of items) {
    const params = Array.from({ length: sql.split('?').length - 1 }, () => 'x');
    const plan = h.db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params).map((row) => row.detail);
    assert.ok(plan.some((line) => line.startsWith('SEARCH')) && !plan.some((line) => /^SCAN (run_items|i|r)\b/.test(line)), `${sql}\n${plan.join('\n')}`);
  }
});

test('an effect left open is unknown after a start whichever run it is in; settled ones stay, and a second start finds none', () => {
  const h = harness();
  run(h.db, 'run_cut', 'running'); // the app died in it
  run(h.db, 'run_quit', 'interrupted'); // a stop had cut it off
  recordShutdownRuns(h.services, ['run_quit']);
  run(h.db, 'run_done', 'done'); // it had ended, its call had not
  run(h.db, 'run_guest', 'done'); // another PC's calls are written into a run that is done from its start (journal.ts guestRun)
  const open = ['run_guest', 'run_cut', 'run_quit', 'run_done'].map((id) => call(h.db, id, 'pending'));
  open.push(call(h.db, 'run_cut', 'none', { own: true, callId: 'c1' })); // an engine's own call without its result
  const settled = (['confirmed', 'failed', 'none'] as const).map((is) => [call(h.db, 'run_cut', is), is] as const);
  const said: string[] = [];
  h.bus.on('run.item', (item) => { if (item.effectStatus === 'unknown') said.push(item.id); });

  const { runs } = start(h);
  assert.deepEqual(open.map((id) => status(h.db, id)), open.map(() => 'unknown'));
  assert.deepEqual(settled.map(([id]) => status(h.db, id)), settled.map(([, is]) => is));
  assert.deepEqual(said, open, 'each is announced once, in the order it was made');
  assert.deepEqual([runs.interrupted, runs.unknownEffects, runs.runIds], [1, open.length, ['run_cut', 'run_quit']]);

  const again = start(h).runs;
  assert.deepEqual([again.interrupted, again.unknownEffects, again.runIds], [0, 0, []]);
});

test('data from before the index: effects that were open at the update are found, and the index holds only open ones', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 155 });
  assert.equal(db.get("SELECT 1 FROM sqlite_master WHERE name = 'run_items_pending'"), undefined);
  run(db, 'run_old', 'done');
  const open = call(db, 'run_old', 'pending');
  const settled = call(db, 'run_old', 'none');
  const h = harness({ db }); // updates it
  const held = () => Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM run_items INDEXED BY run_items_pending WHERE effect_status = 'pending'")?.n);
  assert.equal(held(), 1);
  assert.equal(start(h).runs.unknownEffects, 1);
  assert.deepEqual([status(db, open), status(db, settled), held()], ['unknown', 'none', 0]);
  new RunItemRepo(db).update(settled, { effectStatus: 'pending' });
  assert.equal(held(), 1, 'one that is opened later is in it too');
});

test('the start says how long each step took', () => {
  const steps = laps();
  start(harness(), steps.lap);
  steps.lap('wakes');
  assert.deepEqual(Object.keys(steps.ms), ['runs', 'claims', 'wakes']);
  let at = 5;
  const watch = laps(() => at);
  at = 25.4; watch.lap('network');
  at = 9025.4; watch.lap('sync');
  assert.deepEqual(watch.ms, { network: 20, sync: 9000 }, 'each from the end of the one before');
});
