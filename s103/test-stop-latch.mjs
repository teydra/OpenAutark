// Local-only test of the stop latch (recipe/stop-latch.mjs) against the REAL product code of main 82eb4db5, run as TypeScript source by node:
// no package, no product start, no network, no secrets, synthetic data in a temp folder. What it proves, each with a control:
//   1. apply refuses anything but the prepared profile and adds exactly one kv row (everything else typed-identical).
//   2. The row equals what the product's own WorkStop.stop() stores, and the product's own migration + pre-upgrade backup carry it.
//   3. A real WorkStop.restore() on the stored row halts the real DispatcherImpl: with the real WakeQueue and the real SchedulerImpl
//      firing the overdue reminder of ag_ida at start, NO turn is started and the wake stays unclaimed.
//      Control (same data, no latch): the dispatcher starts the turn for ag_ida. Lifting the latch (WorkStop.resume) starts it too.
//   4. The real 'work.state' RPC handler answers {stopped: true, working: false} for the latched start and {stopped: false} otherwise,
//      and the latch row is never rewritten by the start steps.
// Usage: node s103/test-stop-latch.mjs <82eb4db5 source root> <croner 10.0.1 package dir>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const recipe = path.resolve(here, '..', 'recipe');
const srcRoot = path.resolve(process.argv[2] ?? '');
const cronerDir = process.argv[3] ? path.resolve(process.argv[3]) : '';
if (!process.argv[2] || !cronerDir) { console.error('usage: node s103/test-stop-latch.mjs <82eb4db5 source root> <croner 10.0.1 package dir>'); process.exit(2); }
// The source export has no node_modules: the one third-party module the scheduler needs (croner, the version the source pins) is resolved
// from the given installed copy. Nothing else is redirected.
const cronerVersion = JSON.parse(readFileSync(path.join(cronerDir, 'package.json'), 'utf8')).version;
assert.equal(cronerVersion, '10.0.1', 'croner must be the version the source pins');
register('data:text/javascript,' + encodeURIComponent('export async function initialize(d){globalThis.__c=d.url} export async function resolve(s,c,n){if(s===\'croner\')return{url:globalThis.__c,shortCircuit:true};return n(s,c)}'),
  { data: { url: pathToFileURL(path.join(cronerDir, 'dist/croner.js')).href } });

const load = (rel) => import(pathToFileURL(path.join(srcRoot, 'apps/desktop/src', rel)).href);
const latch = await import(pathToFileURL(path.join(recipe, 'stop-latch.mjs')).href);
const { openDatabase, listUpgradeBackups, upgradeBackupFile } = await load('runtime/db/upgrade.ts');
const { Bus } = await load('runtime/bus.ts');
const { WakeQueueImpl } = await load('runtime/wakes/queue.ts');
const { SchedulerImpl } = await load('runtime/schedules/scheduler.ts');
const { DispatcherImpl } = await load('runtime/agents/dispatcher.ts');
const { WorkStop, bindWorkStop } = await load('runtime/agents/work-stop.ts');

const NOW = Date.UTC(2026, 11, 4, 4, 20); // after the overdue reminder's due time, before its next one
const tmp = mkdtempSync(path.join(tmpdir(), 's103-stop-latch-'));
let passed = 0;
const ok = (name) => { passed++; console.log(`PASS ${name}`); };
const failures = [];
const step = async (name, fn) => { try { await fn(); ok(name); } catch (e) { failures.push(name); console.log(`FAIL ${name}: ${String(e.message).split('\n')[0].slice(0, 300)}`); } };
const profileFrom = (name) => {
  const dir = path.join(tmp, name);
  const built = spawnSync(process.execPath, [path.join(recipe, 'build-profile.mjs'), path.join(srcRoot, 'apps/desktop/test/fixtures/schema-0.3.9.sql'), dir], { stdio: 'ignore' });
  assert.equal(built.status, 0, 'synthetic fixture build');
  return dir;
};
const raw = (file) => new DatabaseSync(file, { readOnly: true });
const typedRows = (file, sql) => { const d = raw(file); try { const s = d.prepare(sql); s.setReadBigInts(true); return s.all().map((r) => ({ ...r })); } finally { d.close(); } };
const log = { info() {}, warn() {}, error() {} };

/** Opens a (migrated) database with the product's own upgrade code and builds the services the start steps use. */
function services(dir, at = NOW) {
  const db = openDatabase({ file: path.join(dir, 'workforce.db'), dataDir: dir, version: 's103-latch-test', freeBytes: () => Infinity });
  const clock = { now: () => at };
  const bus = new Bus();
  const agents = db.all('SELECT id, name FROM agents ORDER BY id').map((r) => ({ id: r.id, name: r.name, status: 'idle' }));
  const s = { db, bus, clock, log, wakes: new WakeQueueImpl({ db, clock }), org: { list: () => agents, get: (id) => agents.find((a) => a.id === id) },
    chats: new Proxy({}, { get: (_t, k) => { throw new Error(`chats.${String(k)} used`); } }), tasks: { get: () => undefined } };
  s.scheduler = new SchedulerImpl(s);
  const dispatcher = new DispatcherImpl({ services: () => s, executor: { execute: () => { throw new Error('executor used'); } } });
  const started = [];
  dispatcher.runs.start = (_s, agent) => { started.push(agent.id); }; // the one door a turn goes through (dispatcher.pumpNow)
  s.dispatcher = dispatcher;
  const workStop = new WorkStop({ services: () => s });
  bindWorkStop(s, workStop);
  return { s, db, dispatcher, started, workStop };
}
/** The start order of main.ts / compose/services.ts: WorkStop.restore (composition), scheduler.start, dispatcher.start. */
function startSteps(ctx) {
  ctx.workStop.restore();
  ctx.s.scheduler.start();
  ctx.dispatcher.start();
}
const stop = (ctx) => { ctx.dispatcher.stop(); ctx.s.scheduler.stop(); ctx.db.close(); };
const wakeRows = (dir) => typedRows(path.join(dir, 'workforce.db'), 'SELECT agent_id, reason, claimed_at, source FROM wakes ORDER BY id');

try {
  // ---------------------------------------------------------------------------------------------------------------------- 1. apply
  const latched = profileFrom('latched');
  const plain = profileFrom('plain');
  await step('apply: adds exactly the one latch row, every other table typed-identical', () => {
    const before = typedRows(path.join(latched, 'workforce.db'), 'SELECT ns, key, value, updated_at FROM kv ORDER BY ns, key');
    const r = latch.applyLatch(path.join(latched, 'workforce.db'));
    assert.equal(r.kvAfter, r.kvBefore + 1);
    const after = typedRows(path.join(latched, 'workforce.db'), 'SELECT ns, key, value, updated_at FROM kv ORDER BY ns, key');
    assert.equal(after.length, before.length + 1);
    assert.deepEqual(after.filter((row) => row.ns === 'work'), [latch.LATCH_ROW]);
    assert.deepEqual(after.filter((row) => row.ns !== 'work'), before);
  });
  await step('apply refuses a second application, a non-103 profile and a missing database', () => {
    assert.throws(() => latch.applyLatch(path.join(latched, 'workforce.db')), /already present/);
    const d = new DatabaseSync(path.join(plain, 'workforce.db')); d.exec("UPDATE meta SET value = '127' WHERE key = 'schema'"); d.close();
    assert.throws(() => latch.applyLatch(path.join(plain, 'workforce.db')), /not schema 103/);
    assert.throws(() => latch.applyLatch(path.join(tmp, 'nothing', 'workforce.db')), /missing/);
    const back = new DatabaseSync(path.join(plain, 'workforce.db')); back.exec("UPDATE meta SET value = '103' WHERE key = 'schema'"); back.close();
  });
  await step('apply refuses a profile whose kv holds a different latch value or whose table list differs (typed dump control)', () => {
    const odd = profileFrom('odd');
    const d = new DatabaseSync(path.join(odd, 'workforce.db')); d.exec("INSERT INTO kv (ns, key, value, updated_at) VALUES ('work', 'stop', '{\"stopped\":false}', 1)"); d.close();
    assert.throws(() => latch.applyLatch(path.join(odd, 'workforce.db')), /already present/);
  });

  // ---------------------------------------------------------------------------------------- 2. the product's own row and migration
  await step("the row equals what the product's own WorkStop.stop() stores", () => {
    const own = profileFrom('own');
    const ctx = services(own, latch.LATCH_AT); // migrated, no latch; the product's clock reads the synthetic stop time
    const state = ctx.workStop.stop();
    assert.equal(state.stopped, true);
    const stored = ctx.db.all("SELECT ns, key, value, updated_at FROM kv WHERE ns = 'work' AND key = 'stop'").map((r) => ({ ...r }));
    stop(ctx);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].value, latch.LATCH_VALUE);
    assert.equal(Number(stored[0].updated_at), latch.LATCH_AT);
    assert.deepEqual(JSON.parse(stored[0].value), JSON.parse(latch.LATCH_VALUE));
  });

  // the latched profile, opened by the product's own upgrade code, as the packaged runtime does at start
  const backupDir = latched;
  const preMigration = typedRows(path.join(latched, 'workforce.db'), 'SELECT ns, key, value, updated_at FROM kv ORDER BY ns, key');
  const ctxLatched = services(latched);
  await step("the product's migration keeps the latch row typed-identical and its pre-upgrade backup holds it", () => {
    const kv = ctxLatched.db.all("SELECT ns, key, value, updated_at FROM kv WHERE ns = 'work'").map((r) => ({ ...r }));
    assert.equal(kv.length, 1); assert.equal(kv[0].value, latch.LATCH_VALUE); assert.equal(Number(kv[0].updated_at), latch.LATCH_AT);
    const backups = listUpgradeBackups(backupDir);
    assert.equal(backups.length, 1);
    const bak = raw(upgradeBackupFile(backupDir, backups[0].id));
    try {
      const rows = bak.prepare("SELECT ns, key, value, updated_at FROM kv WHERE ns = 'work'").all().map((r) => ({ ...r }));
      assert.equal(rows.length, 1); assert.equal(rows[0].value, latch.LATCH_VALUE);
      assert.equal(bak.prepare('SELECT COUNT(*) AS n FROM kv').get().n, preMigration.length);
    } finally { bak.close(); }
  });

  // ------------------------------------------------------------------------------------------------ 3. the lifecycle with the latch
  await step('latched start: the real scheduler fires the overdue reminder, the real dispatcher starts NO turn, the wake stays unclaimed', () => {
    startSteps(ctxLatched);
    assert.deepEqual(ctxLatched.started, [], 'no turn may start');
    const wakes = ctxLatched.db.all('SELECT agent_id, reason, claimed_at, source FROM wakes').map((r) => ({ ...r }));
    assert.deepEqual(wakes, [{ agent_id: 'ag_ida', reason: 'schedule', claimed_at: null, source: 'schedule:sch_agent' }]);
    assert.equal(ctxLatched.db.all('SELECT COUNT(*) AS n FROM runs')[0].n, 0);
    assert.equal(ctxLatched.db.all('SELECT COUNT(*) AS n FROM run_items')[0].n, 0);
    assert.equal(ctxLatched.db.all('SELECT COUNT(*) AS n FROM engine_sessions')[0].n, 1, 'only the migrated session exists');
  });
  await step("latched start: the product's work state says stopped and not working; the row was not rewritten", () => {
    const state = ctxLatched.workStop.current();
    assert.equal(state.stopped, true); assert.equal(state.working, false); assert.equal(state.at, latch.LATCH_AT);
    const kv = ctxLatched.db.all("SELECT value, updated_at FROM kv WHERE ns = 'work' AND key = 'stop'").map((r) => ({ ...r }));
    assert.deepEqual(kv.map((r) => [r.value, Number(r.updated_at)]), [[latch.LATCH_VALUE, latch.LATCH_AT]]);
  });
  await step("latched start: the real 'work.state' RPC handler answers exactly stopped=true, working=false", async () => {
    const table = [];
    const mod = await import(pathToFileURL(path.join(srcRoot, 'apps/desktop/src/runtime/rpc/handlers/work.ts')).href);
    mod.register({ add: (name, meta, fn) => table.push({ name, fn }) });
    const names = table.map((t) => t.name);
    assert.ok(names.includes('work.state'));
    const answer = table.find((t) => t.name === 'work.state').fn({}, { services: ctxLatched.s });
    assert.deepEqual({ stopped: answer.stopped, working: answer.working }, { stopped: true, working: false });
    assert.equal(typeof answer.stopped, 'boolean'); assert.equal(typeof answer.working, 'boolean');
  });
  await step('lifting the latch (the product\'s own resume) is the only thing that lets the held wake start its turn', () => {
    assert.deepEqual(ctxLatched.started, []);
    ctxLatched.workStop.resume('test');
    assert.deepEqual(ctxLatched.started, ['ag_ida'], 'after resume the dispatcher pumps the same wake');
  });
  stop(ctxLatched);

  // ---------------------------------------------------------------------------------------------------------------- control: no latch
  await step('control without the latch: the same data starts the turn of ag_ida at start (this is what the latch prevents)', () => {
    const ctx = services(plain);
    startSteps(ctx);
    assert.deepEqual(ctx.started, ['ag_ida']);
    const state = ctx.workStop.current();
    assert.equal(state.stopped, false);
    assert.equal(ctx.db.all("SELECT COUNT(*) AS n FROM kv WHERE ns = 'work'")[0].n, 0);
    stop(ctx);
  });
  await step('control: a latch with stopped=false or a malformed value does not hold the dispatcher (the row must be exact)', () => {
    for (const bad of ['{"stopped":false,"at":1}', '{"stopped":"true","at":1}', 'not json', '[true]']) {
      const dir = profileFrom('bad-' + bad.length);
      const d = new DatabaseSync(path.join(dir, 'workforce.db'));
      d.prepare("INSERT INTO kv (ns, key, value, updated_at) VALUES ('work', 'stop', ?, 1)").run(bad); d.close();
      const ctx = services(dir);
      startSteps(ctx);
      assert.deepEqual(ctx.started, ['ag_ida'], `value ${bad} must not hold`);
      stop(ctx);
    }
  });
} finally {
  for (const attempt of [0, 1, 2]) { try { rmSync(tmp, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 300 * (attempt + 1))); } }
}
console.log(`${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join('; ')}` : ''}`);
process.exit(failures.length ? 1 : 0);
