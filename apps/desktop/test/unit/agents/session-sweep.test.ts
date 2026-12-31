// 6.1.17 (23.12.2026): the native sessions nothing resumes any more leave the disk (agents/session-sweep.ts, engines/claude/stale.ts,
// CodexEngine.deleteSession) – and every other one stays: bound, young, written since, used by a running turn, read by a fork,
// another company's in the same login, a detected or linked login's, and all of them while a raw copy of the company lies beside it.
// Real files in a temp folder, the real engines over a scripted CLI. Owns: these assertions only. Never a real login or transcript.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import * as path from 'node:path';
import { EVERY_MS, KEEP_MS, SessionSweep } from '../../../src/runtime/agents/session-sweep.ts';
import { realDir, saveRecord } from '../../../src/runtime/git/records.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { copyBeside } from '../../../src/runtime/accounts/company-copies.ts';
import { otherCompanies } from '../../../src/runtime/accounts/company-homes.ts';
import { createDataLifecycle } from '../../../src/runtime/compose/data-lifecycle.ts';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { nodeFiles, type FileOps } from '../../../src/runtime/engines/claude/files.ts';
import { deleteLeft, deleteStale } from '../../../src/runtime/engines/claude/stale.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManagedPathStore } from '../../../src/runtime/engines/managed-path.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { createPaths } from '../../../src/runtime/system/paths.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor } from '../engines/fakes.ts';
import { managedStore, openedBefore } from '../engines/managed-fixture.ts';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 23, 20);
const folderName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** A company's folder with its database, held open as its running app holds it; `device`: its own device row. */
function company(dir: string, device: string, now: () => number) {
  mkdirSync(dir, { recursive: true });
  const db = new Db(path.join(dir, 'workforce.db'));
  migrate(db);
  db.run("INSERT INTO devices (id, name, kind, role, fingerprint, self) VALUES (?, 'PC', 'pc', 'home', 'f', 1)", [device]);
  return { db, store: new ManagedPathStore({ db, now, device: () => device }) };
}

/** One login shared by two companies of this PC, this company's database and the sweep over the real Claude engine. */
function world(t: TestContext, options: { files?: Partial<FileOps>; device?: string; onDisk?: boolean } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-session-sweep-'));
  const clock = { at: NOW, now: () => clock.at };
  const device = options.device ?? 'dev_self';
  const companies = { first: path.join(root, 'Autark'), dir: path.join(root, 'Autark Companies') };
  const { db, store } = options.onDisk ? company(path.join(companies.dir, 'company-3'), device, () => clock.at) : managedStore(device, () => clock.at);
  const open = [db]; // closed before the folder goes: Windows removes no open file
  t.after(() => { for (const one of open) one.close(); rmSync(root, { recursive: true, force: true }); });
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
  const sweep = new SessionSweep({ db, clock: clock as any, log, bus, device: () => device, accounts: () => accounts, folders: () => folders, stores: () => [], copy: () => undefined, engine: (id) => (id === 'claude' ? claude : undefined) });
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
  return { root, companies, open, db, store, clock, own, accounts, accountsRoot, workspace, other, claude, sweep, sessions, folders, logged, log, bus, handlers, put, bind, run, group, ended };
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
  const wrote = w.put(31, { fileAge: 26 }); // its mark is older than the turn, its file is not
  w.run('run_long', 'running', 30); // its row names neither account nor session while it runs
  await w.sweep.sweep('claude');
  assert.deepEqual([since.there(), before.there(), wrote.there()], [true, false, true]);
  w.db.run("UPDATE runs SET status = 'done', ended_at = 1");
  await w.sweep.sweep('claude');
  assert.deepEqual([since.there(), wrote.there()], [false, false]);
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

test('Claude Code: of a folder only our own calls run in, every old session goes; nothing by a shortened name, and what is held stops no other', async () => {
  const long = `/w/${'a'.repeat(250)}`;
  const [A, B, YOUNG] = ['a', 'b', 'c'].map((one) => `${one.repeat(8)}-0000-4000-8000-000000000000.jsonl`);
  const at = async (folder: string, cwd: string, held = '') => {
    const gone: string[] = [];
    const changed: Record<string, number> = { [A]: 1, [B]: 1, [YOUNG]: 2, 'mine.jsonl': 1, 'note.txt': 1 };
    const files = { ...nodeFiles, folders: async () => [folder], files: async () => Object.keys(changed), changedAt: async (f: string) => changed[path.basename(f)], rmDir: async () => {}, rm: async (f: string) => { if (path.basename(f) === held) throw new Error('EBUSY'); gone.push(path.basename(f)); } };
    await deleteLeft(files, '/home', cwd, 2);
    return gone;
  };
  const co = path.resolve('/Work/Co'); const own = folderName(co); // C:\Work\Co on Windows
  assert.deepEqual(await at(own, co), [A, B]);
  assert.deepEqual(await at(own, co, A), [B]);
  assert.deepEqual(await at(`${own}-2`, co), []);
  assert.deepEqual([await at(folderName(process.cwd()), ''), await at(own, 'Work/Co')], [[], []], 'an empty or relative folder is none');
  assert.deepEqual(await at(`${folderName(long).slice(0, 200)}-1x2y3z`, long), []);
});

test('it runs when a turn ended, once an hour, never at the start, both engines after a turn of either; after stop never', async (t) => {
  const w = world(t);
  const swept: string[] = [];
  const sweep = new SessionSweep({ db: w.db, clock: w.clock as any, bus: w.bus, device: () => 'dev_self', accounts: () => [], folders: () => [], stores: () => [], copy: () => undefined, engine: () => undefined });
  sweep.sweep = async (engine) => { swept.push(engine); return { deleted: 0, failed: 0 }; };
  sweep.start();
  const emit = async (run: Record<string, unknown>) => { for (const handler of [...w.handlers]) handler(run); await sweep.settled(); return swept.splice(0); };
  assert.deepEqual(swept, []);
  assert.deepEqual(await emit({ status: 'running', engine: 'codex', accountId: 'acc_x' }), []);
  assert.deepEqual(await emit({ status: 'done', endedAt: 1, engine: 'codex', accountId: 'acc_x' }), ['claude', 'codex']);
  assert.deepEqual(await emit({ status: 'done', endedAt: 1, engine: 'codex', accountId: 'acc_y' }), []);
  w.clock.at += EVERY_MS;
  assert.deepEqual(await emit({ status: 'failed', endedAt: 1, engine: 'claude', accountId: 'acc_c' }), ['claude', 'codex']); // a Codex login without turns is cleaned too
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
  const part = path.join(realDir(w.workspace), '.worktrees', 'repo', 'part');
  const foreign = path.join(w.other, '.worktrees', 'repo', 'part');
  w.group('spg_1', null);
  w.db.run('UPDATE split_groups SET cwd = ?, ended_at = 1', [path.join(project, 'desktop')]);
  for (const [id, dir] of [['one', part], ['two', foreign]] as const) {
    saveRecord({ db: w.db, clock: w.clock as any }, { v: 1, taskId: id, path: dir, repo: project, branch: id, base: 'main', state: 'closed',
      split: { groupId: 'spg_1', into: project }, stat: {} } as any);
  }
  const inPart = [part, path.join(part, 'desktop')].map((cwd) => w.put(72, { cwd }));
  const outside = [foreign, path.join(part, 'other'), part + '-2'].map((cwd) => w.put(72, { cwd }));
  const stay = [detected, personal, linked].map((acc) => w.put(24 * 6, { account: acc })); // older: their turn comes before ours
  // A Codex login found on this PC runs in a home of this app (accounts/cli-homes.ts found), and its engine does not ask whose it is.
  const codexHome = (id: string) => path.join(w.accountsRoot, 'codex', id);
  const foundCodex = account({ id: 'acc_xd', provider: 'codex', home: codexHome('acc_xd'), detected: true });
  const ownCodex = account({ id: 'acc_xo', provider: 'codex', home: codexHome('acc_xo') });
  w.clock.at = NOW - 24 * 5 * HOUR;
  for (const acc of [foundCodex, ownCodex]) w.store.pending({ engine: 'codex', account: acc.id, ref: `thr_${acc.id}` });
  w.clock.at = NOW;
  const threads: string[] = [];
  const stores: (readonly string[])[] = [];
  const codex = { staleFiles: async (dirs: readonly string[]) => { stores.push(dirs); return async () => 0; }, deleteSession: async (_account: unknown, ref: string) => { threads.push(ref); return 'deleted'; } };
  const s = {
    db: w.db, clock: w.clock, bus: w.bus, log: w.log, settings: { get: () => ({}) }, paths: { workspace: w.workspace, accounts: w.accountsRoot, data: path.join(w.root, 'company-3') },
    accounts: { list: () => [w.own, detected, personal, linked, foundCodex, ownCodex] }, engines: { get: (id: string) => (id === 'codex' ? codex : w.claude) },
    org: { list: () => [{ id: 'ag_1' }, { id: 'ag_2' }] }, agentCore: { homes: { usable: (id: string) => (id === 'ag_1' ? project : undefined) } },
  } as any;
  const handle = createDataLifecycle(s);
  t.after(() => handle.stop());
  assert.ok(own.there(), 'nothing at the start');
  await w.ended({ engine: 'codex', accountId: ownCodex.id }); // no host: nobody knows whether a copy lies beside it
  for (let i = 0; i < 300 && !w.logged.some((line) => line.level === 'warn'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual([own.there(), threads, w.logged.map((line) => line.data?.reason)], [true, [], ['this start does not know the other companies here']]);
  s.host = { app: { dataDir: path.join(w.root, 'company-3') } };
  w.clock.at += EVERY_MS;
  await w.ended({ engine: 'claude', accountId: w.own.id });
  for (let i = 0; i < 500 && (own.there() || inProject.there() || inPart.some((p) => p.marked()) || !threads.includes('thr_acc_xo')); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([own.there(), inProject.there(), ...stay.map((session) => session.there())], [false, false, true, true, true]);
  assert.deepEqual([...inPart, ...outside].map((p) => p.there()), [false, false, true, true, true]);
  assert.deepEqual(stay.map((session) => session.marked()), [true, true, true]);
  assert.deepEqual(threads, ['thr_acc_xo']);
  assert.ok(stores.length === 1 && stores[0]!.includes(path.dirname(codexHome('acc_xo'))));
});

test('headless (no companies known): it sweeps the logins in its own data folder; in a copied folder the original\'s login stays', async (t) => {
  const w = world(t, { device: '' }); // no device row
  const data = path.join(w.root, 'copy');
  const login = (id: string, folder: string) => account({ id, provider: 'claude', home: path.join(folder, 'accounts', 'claude', id) });
  const accounts = [login('acc_o', path.join(w.root, 'original')), login('acc_h', data)];
  const [original, own] = accounts.map((acc, i) => w.put(24 * (6 - i), { account: acc })); // the original's turn comes first
  const handle = createDataLifecycle({
    db: w.db, clock: w.clock, bus: w.bus, log: w.log, settings: { get: () => ({}) }, paths: createPaths({ data, workspace: w.workspace, resources: w.root, accounts: profileLogins({ dataDir: data } as any) }),
    host: { app: { dataDir: data } }, accounts: { list: () => accounts }, engines: { get: () => w.claude },
  } as any);
  t.after(() => handle.stop());
  await w.ended();
  for (let i = 0; i < 500 && own!.there(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([own!.there(), original!.there(), original!.marked()], [false, true, true]);
});

test('a raw copy of the company beside it: neither sweeps, and the log says so once; two normal companies that run side by side do', async (t) => {
  const w = world(t, { onDisk: true });
  const bound = w.put(24 * 5);
  w.bind('main', bound.ref);
  const dir = path.join(w.companies.dir, 'company-4');
  const copy = company(dir, 'dev_new', w.clock.now); // the copied folder, its app running beside the first
  w.open.push(copy.db);
  w.db.run('ATTACH DATABASE ? AS copy', [path.join(dir, 'workforce.db')]);
  for (const table of ['managed_paths', 'devices']) { w.db.run(`DELETE FROM copy.${table}`); w.db.run(`INSERT INTO copy.${table} SELECT * FROM main.${table}`); }
  w.db.run('DETACH DATABASE copy');
  copy.db.run("INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, updated_at) VALUES ('ag_1', 'main', 'claude', 'acc_c', 'renewed', 1)");
  mkdirSync(w.companies.first); // the first company never ran here
  const s = {
    db: copy.db, clock: w.clock, bus: w.bus, log: w.log, settings: { get: () => ({}) }, paths: { workspace: path.join(dir, 'workspace'), accounts: w.accountsRoot, data: dir },
    host: { app: { dataDir: dir, companies: w.companies } }, accounts: { list: () => [w.own] }, engines: { get: () => w.claude },
    org: { list: () => [{ id: 'ag_1' }] }, agentCore: { homes: { usable: () => w.workspace } }, // copied as an absolute path
  } as any;
  const handle = createDataLifecycle(s);
  t.after(() => handle.stop());
  const stays = () => w.logged.filter((line) => line.message === 'old engine sessions stay').map((line) => line.data?.reason);
  const until = async (done: () => boolean) => { w.clock.at += EVERY_MS; await w.ended(); for (let i = 0; i < 300 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10)); };
  await until(() => stays().length > 0);
  assert.ok(bound.there(), 'the other company is still bound to it');
  assert.deepEqual(stays(), ['company-3 has the same device id: one is a copy of the other']);
  w.clock.at += EVERY_MS;
  await w.ended();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual([bound.there(), stays().length], [true, 1]);
  assert.match(copyBeside({ dataDir: path.join(w.companies.dir, 'company-3'), companies: w.companies }, 'dev_self') ?? '', /^company-4 has the same device id/); // and the other way round
  // An id that cannot be read counts as a copy.
  w.db.run('ALTER TABLE devices RENAME TO devices_away');
  await until(() => stays().length > 1);
  assert.deepEqual([bound.there(), /^company-3 cannot be read and may be a copy: /.test(String(stays()[1]))], [true, true]);
  w.db.run('ALTER TABLE devices_away RENAME TO devices');
  // Two companies with ids of their own, both running (their databases open, their leases held): the sweep works.
  w.db.run("UPDATE devices SET id = 'dev_three' WHERE self = 1");
  await until(() => !bound.there());
  assert.deepEqual([bound.there(), stays().length], [false, 2]);
});

test('a copy in a folder with capital letters is one too; our own folder in another spelling is no other company', async (t) => {
  const w = world(t, { onDisk: true });
  const app = { dataDir: path.join(w.companies.dir, 'company-3'), companies: w.companies };
  mkdirSync(w.companies.first);
  const old = w.put(24 * 5);
  const copy = company(path.join(w.companies.dir, 'Company-4'), 'dev_self', w.clock.now); // starts as --company=company-4 where case does not count
  const sweep = new SessionSweep({ db: w.db, clock: w.clock as any, device: () => 'dev_self', accounts: () => w.accounts, folders: () => w.folders, stores: () => [], copy: () => copyBeside(app, 'dev_self'), engine: () => w.claude });
  await sweep.sweep('claude');
  assert.deepEqual([old.there(), copyBeside(app, 'dev_self')], [true, 'Company-4 has the same device id: one is a copy of the other']);
  copy.db.run("UPDATE devices SET id = 'dev_four' WHERE self = 1");
  copy.db.close();
  await sweep.sweep('claude');
  assert.equal(old.there(), false);
  const spelled = path.join(w.companies.dir, 'COMPANY-3');
  if (existsSync(spelled)) assert.deepEqual(otherCompanies({ ...app, dataDir: spelled }).map((dir) => path.basename(dir)), ['Autark', 'Company-4']); // only where the file system ignores case
});

test('Claude catches up even when a few deletes take 20 seconds, with a bound on concurrent file work', async (t) => {
  const w = world(t);
  for (let i = 0; i < 21; i++) w.put(36);
  const remove = w.claude.deleteSession.bind(w.claude);
  let active = 0, peak = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  w.claude.deleteSession = async (...args) => {
    peak = Math.max(peak, ++active);
    await gate;
    w.clock.at += 4_000;
    try { return await remove(...args); } finally { active--; }
  };
  const result = w.sweep.sweep('claude');
  const first = active;
  release();
  assert.deepEqual(await result, { deleted: 21, failed: 0 });
  assert.ok(first > 1 && peak <= 8);
});

test('a busy Claude sweep holds up neither Codex nor shutdown; no further file goes after stop', async (t) => {
  const w = world(t);
  const started: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const sweep = new SessionSweep({ db: w.db, clock: w.clock as any, bus: w.bus, device: () => 'dev_self', accounts: () => w.accounts,
    folders: () => w.folders, stores: () => [], copy: () => undefined, engine: () => w.claude });
  const real = sweep.sweep.bind(sweep);
  sweep.sweep = async (engine) => {
    started.push(engine);
    if (engine === 'claude') await hold;
    return real(engine);
  };
  const old = w.put(72);
  sweep.start();
  await w.ended({ engine: 'codex', accountId: 'acc_x' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const beforeRelease = [...started];
  sweep.stop();
  release();
  await sweep.settled();
  assert.ok(old.there());
  assert.deepEqual(beforeRelease, ['claude', 'codex']);
});

test('the pick reads protections once, a turn older than two days is named only once', (t) => {
  const w = world(t);
  w.run('run_long', 'running', 49);
  w.put(33);
  for (let i = 0; i < 12; i++) w.put(72);
  const get = t.mock.method(w.db, 'get');
  const all = t.mock.method(w.db, 'all');
  assert.equal(w.sweep.stale('claude').rows.length, 12);
  assert.ok(get.mock.callCount() + all.mock.callCount() <= 4);
  w.sweep.stale('claude');
  assert.deepEqual(w.logged.map((line) => [line.level, line.data?.since]), [['warn', NOW - 49 * HOUR]]);
});
