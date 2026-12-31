// 6.1.17 (23.12.2026), 31.12.2026: the files of old Codex threads leave every login of this app without a server, then an app-server
// that runs clears its records (agents/session-sweep.ts, engines/codex/stale.ts, CodexEngine.deleteSession), and what Codex answers
// decides how the sweep goes on. The other rules: session-sweep.test.ts. Real files in a temp folder, the real engine over a
// scripted app-server.
// Owns: these assertions only. Never a real login or rollout.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import * as path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { SessionSweep, SWEEP_MS } from '../../../src/runtime/agents/session-sweep.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { RpcError, threadHeld } from '../../../src/runtime/engines/codex/rpc.ts';
import { ManagedPathStore } from '../../../src/runtime/engines/managed-path.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput } from '../engines/fakes.ts';
import { managedStore } from '../engines/managed-fixture.ts';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 23, 20);

/** The real Codex engine over a scripted app-server, its rollouts in a login of this app, and the sweep of one company. */
function codexWorld(t: TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-session-sweep-codex-'));
  const { db } = managedStore('dev_self', () => NOW);
  const acc = account({ id: 'acc_x', home: path.join(root, 'logins', 'codex', 'acc_x') });
  const workspace = path.join(root, 'company-3', 'workspace');
  const other = path.join(root, 'company-4', 'workspace');
  for (const dir of [workspace, other]) mkdirSync(dir, { recursive: true });
  const on: { clean: () => void; answer: (ref: string) => { code: number; message: string } | undefined } = { clean: () => {}, answer: () => undefined };
  const deletes: string[] = [];
  const { spawn, calls } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.id === undefined || !msg.method) return;
      if (msg.method === 'thread/backgroundTerminals/clean') on.clean();
      if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'codex_cli_rs/0.172.0 (x) fake' } });
      else if (msg.method === 'thread/delete') { deletes.push(msg.params.threadId); const error = on.answer(msg.params.threadId); child.send(error ? { id: msg.id, error } : { id: msg.id, result: {} }); }
      else if (msg.method === 'thread/start') child.send({ id: msg.id, result: { thread: { id: 'thr_open' } } });
      else if (msg.method === 'turn/start') {
        child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
        child.send({ method: 'turn/completed', params: { threadId: 'thr_open', turn: { id: 'turn_1', status: 'completed' } } });
      } else child.send({ id: msg.id, result: {} });
    };
  });
  const codex = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir: string) => dir, managed: new ManagedPathStore({ db, now: () => NOW, device: () => 'dev_self' }), env: {} } as ConstructorParameters<typeof CodexEngine>[0]);
  t.after(async () => { await codex.dispose(); rmSync(root, { recursive: true, force: true }); });
  const old = (age: number) => new ManagedPathStore({ db, now: () => NOW - age * HOUR, device: () => 'dev_self' });
  const clock = { at: NOW, now: () => clock.at };
  const logged: { message: string }[] = [];
  const log = { info: (message: string) => logged.push({ message }), warn: (message: string) => logged.push({ message }) } as any;
  /** A thread marked 30 (`mark`) hours ago with its rollout, last written `age` hours ago; `known`: the mark holds its path. `first`: another first line. `login`: it lies in another login. `base`: the thread whose history it reads. */
  const put = (ref: string, o: { age?: number; mark?: number; cwd?: string; known?: boolean; first?: string; login?: string; base?: string } = {}) => {
    const day = path.join(path.dirname(acc.home!), o.login ?? 'acc_x', 'sessions', '2026', '12', '22');
    mkdirSync(day, { recursive: true });
    const file = path.join(day, `rollout-2026-12-22T10-00-00-${ref}.jsonl`);
    const meta = { type: 'session_meta', payload: { id: ref, base_instructions: { text: 'ü'.repeat(200_000) }, cwd: o.cwd ?? workspace, ...(o.base ? { history_base: { thread_id: o.base } } : {}) } }; // longer than one read
    writeFileSync(file, `${o.first ?? JSON.stringify(meta)}\n{"type":"event_msg"}\n`);
    const written = new Date(NOW - (o.age ?? 30) * HOUR);
    utimesSync(file, written, written);
    old(o.mark ?? 30).pending({ engine: 'codex', account: 'acc_x', ref }, o.known ? file : undefined);
    return file;
  };
  const bind = (ref: string) => db.run("INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, updated_at) VALUES ('ag_1', 'main', 'codex', 'acc_x', ?, 1)", [ref]);
  const marks = () => db.all<{ session_ref: string }>('SELECT session_ref FROM managed_paths WHERE updated_at < ? ORDER BY session_ref', [NOW - HOUR]).map((row) => row.session_ref);
  /** The sweep of one app start. */
  const start = (random: () => number) => new SessionSweep({ db, clock: clock as any, log, device: () => 'dev_self', accounts: () => [{ ...acc }], folders: () => [workspace], stores: () => [path.join(root, 'logins', 'codex')], copy: () => undefined, engine: () => codex, random });
  const sweep = start(() => 0); // all alike: the oldest first
  /** One turn, and its seal: it dates the mark of thr_open anew a moment after the turn's end. */
  const serve = async () => {
    assert.equal((await codex.run(turnInput({ account: acc }).input)).stop, 'done');
    await (codex as any).trust.settled();
  };
  return { acc, workspace, other, codex, clock, logged, on, deletes, calls, put, bind, marks, start, sweep, serve };
}

test('Codex: the files go without a server and none is started; a server that runs clears its records, and only then the mark goes', async (t) => {
  const w = codexWorld(t);
  const old = w.put('thr_old');
  const bound = w.put('thr_bound');
  w.bind('thr_bound');
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([existsSync(old), existsSync(bound), w.calls.length, w.marks()], [false, true, 0, ['thr_bound', 'thr_old']]);
  await w.serve();
  w.on.answer = () => ({ code: -32000, message: 'busy' });
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 1 });
  assert.deepEqual(w.marks(), ['thr_bound', 'thr_old']);
  w.on.answer = () => undefined;
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [['thr_old', 'thr_old'], ['thr_bound']]);
});

test('Codex: an hour after its last write a thread goes', async (t) => {
  const w = codexWorld(t);
  const files = [w.put('thr_ended', { age: 1.1, mark: 1.1 }), w.put('thr_now', { age: 0.9, mark: 0.9 })];
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual(files.map((file) => existsSync(file)), [false, true]);
});

test('Codex: after a plan moved, the files in its first login go too, though no account uses it any more', async (t) => {
  const w = codexWorld(t);
  const files = [w.put('thr_left', { login: 'acc_first' }), w.put('thr_left_known', { login: 'acc_first', known: true })];
  const others = w.put('thr_others', { login: 'acc_first', cwd: w.other });
  await w.serve();
  w.on.answer = (ref) => ({ code: -32600, message: `no rollout found for thread id ${ref}` }); // its records lie in the first login
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 2, failed: 0 });
  assert.deepEqual([files.some((file) => existsSync(file)), existsSync(others), w.marks()], [false, true, ['thr_others']]);
});

test('Codex: a login folder that is a link is looked through like the others', async (t) => {
  const w = codexWorld(t);
  const file = w.put('thr_linked', { login: 'acc_link' });
  const store = path.dirname(w.acc.home!);
  renameSync(path.join(store, 'acc_link'), path.join(w.other, 'login'));
  symlinkSync(path.join(w.other, 'login'), path.join(store, 'acc_link'), 'junction');
  assert.ok(existsSync(file));
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.equal(existsSync(file), false);
});

test('Codex: a thread another one reads stays until that one is gone, also when Codex packed it', async (t) => {
  for (const packed of [false, true]) {
    const w = codexWorld(t);
    const parent = w.put('thr_parent');
    let fork = w.put('thr_fork', { base: 'thr_parent', age: 0 });
    if (packed) { writeFileSync(`${fork}.zst`, zstdCompressSync(readFileSync(fork))); rmSync(fork); fork += '.zst'; }
    assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
    assert.ok(existsSync(parent));
    const written = new Date(NOW - 30 * HOUR);
    utimesSync(fork, written, written);
    assert.deepEqual([await w.sweep.sweep('codex'), existsSync(fork)], [{ deleted: 1, failed: 0 }, false]);
    assert.deepEqual([await w.sweep.sweep('codex'), existsSync(parent)], [{ deleted: 1, failed: 0 }, false]);
  }
});

test('Codex: a rollout written after its old mark stays', async (t) => {
  const w = codexWorld(t);
  w.put('thr_recent', { age: 0.1 }); // the app ended before the turn's mark was renewed
  w.put('thr_recent_known', { age: 0.1, known: true });
  w.put('thr_old_known', { known: true });
  await w.serve();
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [['thr_old_known'], ['thr_recent', 'thr_recent_known']]);
});

test('Codex: a thread of another folder stays, and one whose rollout does not say its folder', async (t) => {
  const w = codexWorld(t);
  w.put('thr_other', { cwd: w.other });
  w.put('thr_broken', { first: '{broken' });
  w.put('thr_no_cwd', { first: '{"type":"session_meta","payload":{"id":"thr_no_cwd"}}' });
  w.put('thr_foreign', { first: JSON.stringify({ type: 'session_meta', payload: { id: 'thr_else', cwd: w.workspace } }) });
  await w.serve();
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks().length], [[], 4]);
});

test('Codex: only the recorded worktree and not a neighbouring folder after both closed', async (t) => {
  const w = codexWorld(t);
  const part = path.join(w.workspace, '.worktrees', 'repo', 'part');
  const files = [w.put('thr_part', { cwd: part }), w.put('thr_other', { cwd: part + '-2' })];
  const drop = await w.codex.staleFiles([path.dirname(w.acc.home!)]);
  const stale = { before: NOW, folders: [w.workspace], worktrees: [part], free: () => true };
  assert.ok(await drop('thr_part', stale));
  assert.equal(await drop('thr_other', stale), undefined);
  assert.deepEqual(files.map((file) => existsSync(file)), [false, true]);
});

test('Codex: a thread its server still has open stays, file and records', async (t) => {
  const w = codexWorld(t);
  await w.serve(); // thr_open is loaded in the server
  const file = w.put('thr_open');
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.equal(await w.codex.deleteSession(w.acc, 'thr_open', { before: NOW, folders: [w.workspace], free: () => true }), 'kept');
  assert.deepEqual([existsSync(file), w.deletes, w.marks()], [true, [], ['thr_open']]);
  let cleaned = 0;
  w.on.clean = () => { cleaned++; };
  assert.equal(await w.codex.deleteSession(w.acc, 'thr_open'), 'deleted', 'a person who asks for it gets it');
  assert.deepEqual([cleaned, w.deletes], [1, ['thr_open']]);
});

test('Codex: while a login folder cannot be read nothing goes: a link whose target is offline is not an empty folder', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  const file = w.put('thr_here');
  const away = path.join(path.dirname(w.acc.home!), 'acc_away', 'sessions');
  mkdirSync(path.dirname(away), { recursive: true });
  symlinkSync(away + '-offline', away, 'junction');
  await assert.rejects(w.sweep.sweep('codex'), { code: 'ENOENT' });
  assert.deepEqual([existsSync(file), w.deletes, w.marks()], [true, [], ['thr_here']]);
  rmSync(away);
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([existsSync(file), w.marks()], [false, []]);
});

test('Codex: a plan that moves during the sweep: the server of its first login is asked for nothing more', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  w.put('thr_1');
  w.put('thr_2');
  w.on.answer = () => { w.acc.home = path.join(path.dirname(w.acc.home!), 'acc_moved'); return undefined; };
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 2, failed: 0 });
  assert.deepEqual([w.deletes.length, w.marks().length], [1, 2]);
});

const HELD = 'cannot delete thread thr_parent: forked history still references it'; // Codex 0.180.0, seen on 23.12.2026

test('Codex: a thread Codex still needs keeps its mark without a warning; a person who asked for it hears of it', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  w.put('thr_parent');
  w.on.answer = () => ({ code: -32600, message: HELD });
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([w.deletes, w.marks(), w.logged.map((line) => line.message)], [['thr_parent'], ['thr_parent'], ['old engine sessions deleted']]);
  await assert.rejects(w.codex.deleteSession(w.acc, 'thr_parent'), /still references it/);
});

test('Codex: any other refusal is counted and logged and the sweep goes on; only a server that does not answer is asked no more', async (t) => {
  const SILENT = -32000;
  const answers: [number, string][] = [
    [SILENT, 'codex did not answer thread/delete'],
    [-32600, 'failed to locate archived thread id thr_first: Permission denied (os error 13)'],
    [-32601, 'method not found'],
    [-32600, 'Invalid request: unknown variant `thread/delete`, expected one of `thread/start`'],
    [-32603, 'failed to delete thread state: disk I/O error'],
    [-32600, 'The ChatGPT account changed. Switch back and try deleting again.'],
  ];
  for (const [code, message] of answers) {
    assert.equal(threadHeld(new RpcError(code, message)), false, message);
    const w = codexWorld(t);
    w.put('thr_first', { mark: 40 });
    w.put('thr_second');
    await w.serve();
    w.on.answer = () => ({ code, message });
    const asked = code === SILENT ? 1 : 2;
    assert.deepEqual([await w.sweep.sweep('codex'), w.deletes.splice(0).length, w.marks().length], [{ deleted: 2, failed: asked }, asked, 2], message);
    assert.deepEqual(w.logged.map((line) => line.message), ['old engine sessions deleted', 'old engine sessions not deleted'], message);
    w.on.answer = () => undefined;
    assert.deepEqual([await w.sweep.sweep('codex'), w.deletes.sort(), w.marks()], [{ deleted: 0, failed: 0 }, ['thr_first', 'thr_second'], []], message);
  }
  assert.equal(threadHeld(new RpcError(-32600, HELD)), true);
  assert.equal(threadHeld(new RpcError(-32600, 'thread thr_a already has an active writer')), true);
  assert.equal(threadHeld(new RpcError(-32600, 'cannot delete thread while attached thread thr_b exists; delete the attached thread first')), true);
  assert.equal(threadHeld(new RpcError(-32600, 'no rollout found for thread id thr_a')), false, 'gone, not held');
});

/** Always the same row of numbers. */
const seeded = () => { let at = 1; return () => (at = (at * 48271) % 2147483647) / 2147483647; };

test('Codex: all due files go at once; a slow server is asked until the time is over, and one thread it never answers blocks no others', async (t) => {
  const w = codexWorld(t);
  const small = (ref: string) => JSON.stringify({ type: 'session_meta', payload: { id: ref, cwd: w.workspace } });
  const fits = Math.ceil(SWEEP_MS / 3100);
  const refs = ['thr_silent', ...Array.from({ length: fits * 2 }, (_, i) => `thr_${i}`)];
  refs.forEach((ref, i) => w.put(ref, { mark: 90 - i, first: small(ref) }));
  await w.serve();
  const sweep = w.start(seeded());
  w.on.answer = (ref) => { w.clock.at += 3100; return ref === 'thr_silent' ? { code: -32000, message: 'codex did not answer thread/delete' } : undefined; };
  assert.equal((await sweep.sweep('codex')).deleted, refs.length);
  assert.ok(w.deletes.length <= fits, `${w.deletes.length} asked`);
  let rounds = 1;
  while (w.marks().length > 1 && rounds < 20) { rounds++; await sweep.sweep('codex'); }
  assert.deepEqual(w.marks(), ['thr_silent'], `after ${rounds} sweeps`);
});

test('Codex: a mark protected again during the final request stays, also when the server says missing', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  for (const ref of ['thr_deleted', 'thr_gone']) {
    w.put(ref);
    let free = true;
    w.on.answer = () => {
      free = false;
      return ref === 'thr_gone' ? { code: -32600, message: 'no rollout found for thread id thr_gone' } : undefined;
    };
    const result = await w.codex.deleteSession(w.acc, ref, { before: NOW, folders: [w.workspace], free: () => free });
    assert.equal(result, ref === 'thr_gone' ? 'missing' : 'deleted');
    assert.ok(w.marks().includes(ref));
  }
});
