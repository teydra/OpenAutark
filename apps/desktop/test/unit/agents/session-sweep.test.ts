// 6.1.17 (23.12.2026): the native sessions nothing resumes any more leave the disk (agents/session-sweep.ts, engines/claude/stale.ts,
// CodexEngine.deleteSession) – and every other one stays: bound, young, written since, used by a running turn, read by a fork,
// another company's in the same login, a detected or linked login's.
// Real files in a temp folder, the real engines over a scripted CLI. Owns: these assertions only. Never a real login or transcript.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import * as path from 'node:path';
import { EVERY_MS, KEEP_MS, SessionSweep } from '../../../src/runtime/agents/session-sweep.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { nodeFiles, type FileOps } from '../../../src/runtime/engines/claude/files.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { deleteStale } from '../../../src/runtime/engines/claude/stale.ts';
import { ManagedPathStore } from '../../../src/runtime/engines/managed-path.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput } from '../engines/fakes.ts';
import { managedStore, openedBefore } from '../engines/managed-fixture.ts';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 23, 20);
const folderName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** One login shared by two companies of this PC, this company's database and the sweep over the real Claude engine. */
function world(t: TestContext, options: { files?: Partial<FileOps>; device?: string } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-session-sweep-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const clock = { at: NOW, now: () => clock.at };
  const device = options.device ?? 'dev_self';
  const { db, store } = managedStore(device, () => clock.at);
  const accountsRoot = path.join(root, 'logins');
  const own = account({ id: 'acc_c', provider: 'claude', home: path.join(accountsRoot, 'claude', 'acc_c') });
  const accounts = [own];
  const workspace = path.join(root, 'company-3', 'workspace');
  const other = path.join(root, 'company-4', 'workspace');
  for (const dir of [workspace, other]) mkdirSync(dir, { recursive: true });
  const files = { ...nodeFiles, ...options.files };
  const claude = new ClaudeEngine({ supervisor: testSupervisor(fakeSpawn().spawn), finder: fakeFinder({ claude: '/bin/claude' }), tempDir: root, files, env: {}, managed: store });
  const logged: { level: string; message: string; data?: Record<string, unknown> }[] = [];
  const log = { info: (message: string, data?: any) => logged.push({ level: 'info', message, data }), warn: (message: string, data?: any) => logged.push({ level: 'warn', message, data }) } as any;
  const handlers = new Set<(run: any) => void>();
  const bus = { on: (event: string, handler: (run: any) => void) => { if (event !== 'run.upserted') return () => {}; handlers.add(handler); return () => { handlers.delete(handler); }; } } as any;
  const folders = [workspace];
  const sweep = new SessionSweep({ db, clock: clock as any, log, bus, device: () => device, accounts: () => accounts, folders: () => folders, engine: (id) => (id === 'claude' ? claude : undefined) });
  const sessions = new SessionStore({ db, clock: clock as any } as any);

  /** A transcript last written `age` hours ago, with its folder of sub-agent files, and this company's mark of it unless `mark` is false. */
  const put = (age: number, o: { cwd?: string; mark?: boolean; account?: any; ref?: string; fileAge?: number } = {}) => {
    const ref = o.ref ?? randomUUID();
    const acc = o.account ?? own;
    const file = path.join(acc.home, 'projects', folderName(o.cwd ?? workspace), `${ref}.jsonl`);
    const beside = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
    mkdirSync(beside, { recursive: true });
    writeFileSync(path.join(beside, 'agent-1.jsonl'), '{}\n');
    writeFileSync(file, '{"type":"user"}\n');
    const written = new Date(NOW - (o.fileAge ?? age) * HOUR);
    utimesSync(file, written, written);
    if (o.mark !== false) {
      const key = { engine: 'claude', account: acc.id, ref };
      clock.at = NOW - age * HOUR;
      store.seal(key, file, { bytes: 16, tail: 'x' }, '2.1.303');
      clock.at = NOW;
    }
    return { ref, file, folder: path.dirname(beside), there: () => existsSync(file) && existsSync(beside), marked: () => store.transcript({ engine: 'claude', account: acc.id, ref }) !== undefined };
  };
  const bind = (thread: string, ref: string) => db.run("INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, updated_at) VALUES ('ag_1', ?, 'claude', 'acc_c', ?, 1)", [thread, ref]);
  const run = (id: string, status: string, age: number) => db.run("INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at) VALUES (?, 'ag_1', 'message', ?, ?, ?)", [id, status, NOW - age * HOUR, status === 'running' ? null : NOW]);
  const group = (id: string, parent: string | null) => {
    db.run("INSERT OR IGNORE INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_1', 'A', '', 'per_1', 1, 1)");
    db.run("INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, status, created_at, parent_session) VALUES (?, 'ag_1', 'run_p', 'main', 'g', 'running', 1, ?)", [id, parent]);
  };
  const ended = (patch: Record<string, unknown> = {}) => { for (const handler of [...handlers]) handler({ id: 'run_e', status: 'done', endedAt: clock.at, ...patch }); return sweep.settled(); };
  return { root, db, store, clock, own, accounts, accountsRoot, workspace, other, claude, sweep, sessions, folders, logged, log, bus, handlers, put, bind, run, group, ended };
}

test('a session nothing is bound to any more goes a day after its last write, with the folder beside it and its mark', async (t) => {
  const w = world(t);
  const old = w.put(25);
  const young = w.put(23);
  const pending = randomUUID(); // a turn that never sealed: a mark without a path
  const unsealed = w.put(30, { ref: pending, mark: false });
  w.clock.at = NOW - 30 * HOUR;
  w.store.pending({ engine: 'claude', account: 'acc_c', ref: pending });
  w.clock.at = NOW;
  assert.deepEqual(await w.sweep.sweep('claude'), { deleted: 2, failed: 0 });
  assert.deepEqual([existsSync(old.file), existsSync(old.folder), old.marked()], [false, false, false]);
  assert.deepEqual([unsealed.there(), young.there(), young.marked()], [false, true, true]);
  assert.deepEqual(w.logged.map((line) => [line.level, line.data?.count]), [['info', 2]]);
});

test('a bound session stays, however old; its row removed or replaced, it goes', async (t) => {
  const w = world(t);
  const main = w.put(24 * 40);
  const part = w.put(24 * 40);
  w.bind('main', main.ref);
  w.bind('split:spl_1', part.ref);
  await w.sweep.sweep('claude');
  assert.deepEqual([main.there(), part.there(), main.marked()], [true, true, true]);
  w.db.run("DELETE FROM engine_sessions WHERE conversation_id = 'split:spl_1'"); // the part ended (splits/release.ts)
  w.db.run("UPDATE engine_sessions SET session_ref = 'another' WHERE conversation_id = 'main'"); // a renewed session
  assert.equal((await w.sweep.sweep('claude')).deleted, 2);
  assert.deepEqual([main.there(), part.there()], [false, false]);
});

test('another company of the same login: a session without our mark stays, wherever it lies, and so does a marked one outside our folders', async (t) => {
  const w = world(t);
  const theirs = w.put(24 * 30, { cwd: w.other, mark: false });
  const unknown = w.put(24 * 30, { mark: false }); // in our own folder, but no turn of this runtime wrote it
  const elsewhere = w.put(24 * 30, { cwd: w.other }); // a copied database names another folder's session
  const own = w.put(24 * 30);
  assert.deepEqual(await w.sweep.sweep('claude'), { deleted: 1, failed: 0 });
  assert.deepEqual([theirs.there(), unknown.there(), elsewhere.there(), elsewhere.marked(), own.there()], [true, true, true, true, false]);
  w.folders.push(w.other); // the home project of one of our agents
  await w.sweep.sweep('claude');
  assert.deepEqual([theirs.there(), elsewhere.there()], [true, false]);
});

test('a mark of another device stays', async (t) => {
  const w = world(t);
  const s = w.put(24 * 30);
  w.db.run("UPDATE managed_paths SET device_id = 'dev_other'");
  await w.sweep.sweep('claude');
  assert.ok(s.there());
});

test('a running turn holds every session written since it began; when it ended they go', async (t) => {
  const w = world(t);
  const since = w.put(26);
  const before = w.put(31);
  w.run('run_long', 'running', 30); // its row names neither account nor session while it runs
  await w.sweep.sweep('claude');
  assert.deepEqual([since.there(), before.there()], [true, false]);
  w.db.run("UPDATE runs SET status = 'done', ended_at = 1");
  await w.sweep.sweep('claude');
  assert.equal(since.there(), false);
});

test('the parent session of an open split group stays for its forks; a broken entry of another group stops nothing', async (t) => {
  const w = world(t);
  const parent = w.put(24 * 5);
  const free = w.put(24 * 5);
  w.group('spg_1', JSON.stringify({ engine: 'claude', accountId: 'acc_c', ref: parent.ref }));
  w.group('spg_2', '{broken');
  w.group('spg_3', null);
  await w.sweep.sweep('claude');
  assert.deepEqual([parent.there(), free.there()], [true, false]);
  w.db.run('UPDATE split_groups SET ended_at = 1');
  await w.sweep.sweep('claude');
  assert.equal(parent.there(), false);
});

test('the parent of a native fork that has not started stays, resumed by id or by file', async (t) => {
  const w = world(t);
  const parent = w.put(24 * 5);
  openedBefore(w.claude, parent.ref, 'acc_c');
  await w.claude.fork({ runId: 'run_1', agentId: 'ag_1', account: w.own, parentRef: parent.ref, cwd: w.workspace, model: 'opus' } as any);
  await w.sweep.sweep('claude');
  assert.deepEqual([parent.there(), parent.marked()], [true, true]);
  const forks = (w.claude as any).forks as { pending: Map<string, string>; reads(ref: string): boolean };
  const [id] = [...forks.pending.keys()];
  forks.pending.set(id!, parent.ref); // the parent ran in the same folder: resumed by id
  assert.ok(forks.reads(parent.ref));
  forks.pending.clear();
  await w.sweep.sweep('claude');
  assert.equal(parent.there(), false);
});

test('a session bound again while the sweep runs stays, and so does a file written after its mark', async (t) => {
  let hook = () => {};
  const w = world(t, { files: { changedAt: async (file) => { const at = await nodeFiles.changedAt(file); hook(); return at; } } });
  const again = w.put(24 * 5);
  hook = () => { hook = () => {}; w.bind('main', again.ref); };
  await w.sweep.sweep('claude');
  assert.deepEqual([again.there(), again.marked()], [true, true]);
  const written = w.put(24 * 5, { fileAge: 1 });
  await w.sweep.sweep('claude');
  assert.deepEqual([written.there(), written.marked()], [true, true]);
});

test('a file that cannot be deleted is named once and tried again; the others go', async (t) => {
  let held = '';
  const w = world(t, { files: { rm: async (file) => { if (file === held) throw new Error('EBUSY'); await nodeFiles.rm(file); } } });
  const stuck = w.put(50);
  const next = w.put(40);
  held = stuck.file;
  assert.deepEqual(await w.sweep.sweep('claude'), { deleted: 1, failed: 1 });
  assert.deepEqual([existsSync(stuck.file), stuck.marked(), next.there()], [true, true, false]);
  assert.deepEqual(w.logged.filter((line) => line.level === 'warn').map((line) => [line.data?.count, line.data?.error]), [[1, 'Error: EBUSY']]);
  held = '';
  assert.equal((await w.sweep.sweep('claude')).deleted, 1);
  assert.equal(existsSync(stuck.file), false);
});

test('Claude Code: nothing goes without a proof that it is stale, by a name that is no session id, or from a detected login', async (t) => {
  const w = world(t);
  const s = w.put(24 * 5);
  const stale = { before: NOW, folders: [w.workspace], free: () => true };
  assert.equal(await w.claude.deleteSession(w.own, s.ref), 'kept');
  assert.equal(await w.claude.deleteSession({ ...w.own, detected: true }, s.ref, stale), 'kept');
  assert.equal(await w.claude.deleteSession({ ...w.own, home: undefined }, s.ref, stale), 'kept');
  for (const ref of ['', '..', `..${path.sep}x`, '*']) assert.equal(await w.claude.deleteSession(w.own, ref, stale), 'kept');
  assert.ok(s.there());
  assert.equal(await w.claude.deleteSession(w.own, randomUUID(), stale), 'missing');
});

test('Claude Code: the project folder is compared without case, and a long one by its shortened name', async () => {
  const ref = randomUUID();
  const long = `/w/${'a'.repeat(250)}`;
  const at = async (folder: string, cwd: string) => {
    const gone: string[] = [];
    const file = path.join('/home', 'projects', folder, `${ref}.jsonl`);
    const files = { ...nodeFiles, folders: async () => [folder], size: async (f: string) => (f === file ? 1 : undefined), changedAt: async () => 1, rm: async (f: string) => { gone.push(f); }, rmDir: async (f: string) => { gone.push(f); } };
    return [await deleteStale(files, '/home', ref, { before: 2, folders: [cwd], free: () => true }, () => false), gone.length];
  };
  assert.deepEqual(await at('c--Work-Co', 'C:\\Work\\Co'), ['deleted', 2]);
  assert.deepEqual(await at(`${folderName(long).slice(0, 200)}-1x2y3z`, long), ['deleted', 2]);
  assert.deepEqual(await at('c--Work-Co-2', 'C:\\Work\\Co'), ['kept', 0]);
});

test('Codex: the sweep deletes over a server that runs and starts none; a refused delete keeps the mark for the next sweep', async (t) => {
  const { db, store } = managedStore('dev_self', () => NOW);
  const acc = account({ id: 'acc_x' });
  let refuse = true;
  const deletes: string[] = [];
  const { spawn, calls } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id === undefined || !msg.method) return;
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'codex_cli_rs/0.172.0 (x) fake' } });
      else if (msg.method === 'thread/delete') { deletes.push(msg.params.threadId); child.send(refuse ? { id: msg.id, error: { code: -32000, message: 'busy' } } : { id: msg.id, result: {} }); }
      else if (msg.method === 'thread/start') child.send({ id: msg.id, result: { thread: { id: 'thr_open' } } });
      else if (msg.method === 'turn/start') {
        child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
        child.send({ method: 'turn/completed', params: { threadId: 'thr_open', turn: { id: 'turn_1', status: 'completed' } } });
      } else child.send({ id: msg.id, result: {} });
    };
  });
  const codex = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir: string) => dir, managed: store, env: { CODEX_HOME: mkdtempSync(path.join(os.tmpdir(), 'wf-session-sweep-codex-')) } } as ConstructorParameters<typeof CodexEngine>[0]);
  t.after(() => codex.dispose());
  const old = new ManagedPathStore({ db, now: () => NOW - 30 * HOUR, device: () => 'dev_self' });
  old.pending({ engine: 'codex', account: 'acc_x', ref: 'thr_old' });
  old.pending({ engine: 'codex', account: 'acc_x', ref: 'thr_bound' });
  db.run("INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, updated_at) VALUES ('ag_1', 'main', 'codex', 'acc_x', 'thr_bound', 1)");
  const marks = () => db.all<{ session_ref: string }>("SELECT session_ref FROM managed_paths WHERE updated_at < ? ORDER BY session_ref", [NOW - HOUR]).map((row) => row.session_ref);
  const sweep = new SessionSweep({ db, clock: { now: () => NOW } as any, device: () => 'dev_self', accounts: () => [acc], folders: () => [], engine: () => codex });

  assert.deepEqual(await sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([calls.length, marks()], [0, ['thr_bound', 'thr_old']], 'no server is started for it');
  assert.equal((await codex.run(turnInput({ account: acc }).input)).stop, 'done');
  assert.deepEqual(await sweep.sweep('codex'), { deleted: 0, failed: 1 });
  assert.deepEqual(marks(), ['thr_bound', 'thr_old']);
  refuse = false;
  assert.deepEqual(await sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([deletes, marks()], [['thr_old', 'thr_old'], ['thr_bound']]);
});

test('it runs when a turn ended, once an hour, never at the start; Codex only for the account whose turn ended; after stop never', async (t) => {
  const w = world(t);
  const swept: string[] = [];
  const sweep = new SessionSweep({ db: w.db, clock: w.clock as any, bus: w.bus, device: () => 'dev_self', accounts: () => [], folders: () => [], engine: () => undefined });
  sweep.sweep = async (engine, only) => { swept.push(only ? `${engine}:${only}` : engine); return { deleted: 0, failed: 0 }; };
  sweep.start();
  const emit = async (run: Record<string, unknown>) => { for (const handler of [...w.handlers]) handler(run); await sweep.settled(); return swept.splice(0); };
  assert.deepEqual(swept, []);
  assert.deepEqual(await emit({ status: 'running', engine: 'codex', accountId: 'acc_x' }), []);
  assert.deepEqual(await emit({ status: 'done', endedAt: 1, engine: 'codex', accountId: 'acc_x' }), ['claude', 'codex:acc_x']);
  assert.deepEqual(await emit({ status: 'done', endedAt: 1, engine: 'codex', accountId: 'acc_y' }), ['codex:acc_y']);
  w.clock.at += EVERY_MS;
  assert.deepEqual(await emit({ status: 'failed', endedAt: 1, engine: 'claude', accountId: 'acc_c' }), ['claude']);
  sweep.stop();
  w.clock.at += EVERY_MS;
  assert.deepEqual(await emit({ status: 'done', endedAt: 1 }), []);
  assert.ok(KEEP_MS >= 24 * HOUR);
});

test('wired (compose/data-lifecycle.ts): only logins this app made on this PC; a detected, a foreign and a linked one stay', async (t) => {
  const w = world(t, { device: '' }); // no device row: this PC's id is ''
  const detected = account({ id: 'acc_d', provider: 'claude', home: path.join(w.accountsRoot, 'claude', 'acc_d'), detected: true });
  const personal = account({ id: 'acc_p', provider: 'claude', home: path.join(w.root, 'user', '.claude') });
  const linked = account({ id: 'acc_l', provider: 'claude', home: path.join(w.accountsRoot, 'claude', 'acc_l'), deviceId: 'dev_2' });
  const project = path.join(w.root, 'project');
  mkdirSync(project);
  const own = w.put(24 * 5);
  const inProject = w.put(24 * 5, { cwd: project });
  const stay = [detected, personal, linked].map((acc) => w.put(24 * 6, { account: acc })); // older: their turn comes before ours
  // A Codex login found on this PC runs in a home of this app (accounts/cli-homes.ts found), and its engine does not ask whose it is.
  const codexHome = (id: string) => path.join(w.accountsRoot, 'codex', id);
  const foundCodex = account({ id: 'acc_xd', provider: 'codex', home: codexHome('acc_xd'), detected: true });
  const ownCodex = account({ id: 'acc_xo', provider: 'codex', home: codexHome('acc_xo') });
  w.clock.at = NOW - 24 * 5 * HOUR;
  for (const acc of [foundCodex, ownCodex]) w.store.pending({ engine: 'codex', account: acc.id, ref: `thr_${acc.id}` });
  w.clock.at = NOW;
  const threads: string[] = [];
  const codex = { deleteSession: async (_account: unknown, ref: string) => { threads.push(ref); return 'deleted'; } };
  const s = {
    db: w.db, clock: w.clock, bus: w.bus, log: w.log, settings: { get: () => ({}) }, paths: { workspace: w.workspace, accounts: w.accountsRoot, data: path.join(w.root, 'company-3') },
    accounts: { list: () => [w.own, detected, personal, linked, foundCodex, ownCodex] }, engines: { get: (id: string) => (id === 'codex' ? codex : w.claude) },
    org: { list: () => [{ id: 'ag_1' }, { id: 'ag_2' }] }, agentCore: { homes: { usable: (id: string) => (id === 'ag_1' ? project : undefined) } },
  } as any;
  const handle = createDataLifecycle(s);
  t.after(() => handle.stop());
  assert.ok(own.there(), 'nothing at the start');
  for (const acc of [foundCodex, ownCodex]) await w.ended({ engine: 'codex', accountId: acc.id }); // one after another: ours is the last
  for (let i = 0; i < 500 && (own.there() || inProject.there() || !threads.includes('thr_acc_xo')); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([own.there(), inProject.there(), ...stay.map((session) => session.there())], [false, false, true, true, true]);
  assert.deepEqual(stay.map((session) => session.marked()), [true, true, true]);
  assert.deepEqual(threads, ['thr_acc_xo']);
});
