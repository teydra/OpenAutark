// 6.1.17 (23.12.2026): old Codex threads leave the disk over an app-server that runs (agents/session-sweep.ts, CodexEngine.deleteSession,
// engines/codex/stale.ts), and what Codex answers decides how the sweep goes on: a refusal about one thread, or a server that does
// not answer. The other rules: session-sweep.test.ts. Real files in a temp folder, the real engine over a scripted app-server.
// Owns: these assertions only. Never a real login or rollout.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsp, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import * as path from 'node:path';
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
  const day = path.join(acc.home!, 'sessions', '2026', '12', '22');
  mkdirSync(day, { recursive: true });
  /** A thread marked 30 (`mark`) hours ago with its rollout, last written `age` hours ago; `known`: the mark holds its path. `first`: another first line. */
  const put = (ref: string, o: { age?: number; mark?: number; cwd?: string; known?: boolean; first?: string } = {}) => {
    const file = path.join(day, `rollout-2026-12-22T10-00-00-${ref}.jsonl`);
    const meta = { type: 'session_meta', payload: { id: ref, base_instructions: { text: 'ü'.repeat(200_000) }, cwd: o.cwd ?? workspace } }; // longer than one read
    writeFileSync(file, `${o.first ?? JSON.stringify(meta)}\n{"type":"event_msg"}\n`);
    const written = new Date(NOW - (o.age ?? 30) * HOUR);
    utimesSync(file, written, written);
    old(o.mark ?? 30).pending({ engine: 'codex', account: 'acc_x', ref }, o.known ? file : undefined);
    return file;
  };
  const bind = (ref: string) => db.run("INSERT INTO engine_sessions (agent_id, conversation_id, engine, account_id, session_ref, updated_at) VALUES ('ag_1', 'main', 'codex', 'acc_x', ?, 1)", [ref]);
  const marks = () => db.all<{ session_ref: string }>('SELECT session_ref FROM managed_paths WHERE updated_at < ? ORDER BY session_ref', [NOW - HOUR]).map((row) => row.session_ref);
  /** The sweep of one app start. */
  const start = (random: () => number) => new SessionSweep({ db, clock: clock as any, log, device: () => 'dev_self', accounts: () => [{ ...acc }], folders: () => [workspace], copy: () => undefined, engine: () => codex, random });
  const sweep = start(() => 0); // all alike: the oldest first
  /** One turn, and its seal: it dates the mark of thr_open anew a moment after the turn's end. */
  const serve = async () => {
    assert.equal((await codex.run(turnInput({ account: acc }).input)).stop, 'done');
    await (codex as any).trust.settled();
  };
  return { acc, workspace, other, codex, clock, logged, on, deletes, calls, put, bind, marks, start, sweep, serve };
}

test('Codex: the sweep deletes over a server that runs and starts none; a refused delete keeps the mark for the next sweep', async (t) => {
  const w = codexWorld(t);
  w.put('thr_old');
  w.put('thr_bound');
  w.bind('thr_bound');
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.calls.length, w.marks()], [0, ['thr_bound', 'thr_old']], 'no server is started for it');
  await w.serve();
  w.on.answer = () => ({ code: -32000, message: 'busy' });
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 1 });
  assert.deepEqual(w.marks(), ['thr_bound', 'thr_old']);
  w.on.answer = () => undefined;
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [['thr_old', 'thr_old'], ['thr_bound']]);
});

test('Codex: a rollout written after its old mark stays, found by the path of its mark or by its name', async (t) => {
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
  const stale = { before: NOW, folders: [w.workspace], free: () => true };
  w.put('thr_mine');
  assert.equal(await w.codex.deleteSession({ ...w.acc, detected: true }, 'thr_mine', stale), 'kept');
  assert.equal(await w.codex.deleteSession({ ...w.acc, home: undefined }, 'thr_mine', stale), 'kept');
  assert.deepEqual(w.deletes, []);
});

test('Codex: absence in this home proves nothing about a pending mark without a known path', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  rmSync(w.put('thr_gone'));
  rmSync(w.put('thr_gone_known', { known: true }));
  const stale = { before: NOW, folders: [w.workspace], free: () => false };
  assert.equal(await w.codex.deleteSession(w.acc, 'thr_gone', stale), 'kept');
  assert.deepEqual(w.marks(), ['thr_gone', 'thr_gone_known']);
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [[], ['thr_gone']]);
});

test('Codex: pending marks share one walk per sweep; the next sweep finds a rollout that returned', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  const first = w.put('thr_first');
  const day = path.dirname(first);
  for (const file of [first, w.put('thr_second'), w.put('thr_third')]) rmSync(file);
  const reads = t.mock.method(fsp, 'readdir');
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.equal(reads.mock.calls.filter((call) => call.arguments[0] === day).length, 1);
  assert.equal(w.marks().length, 3);
  w.put('thr_second');
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual(w.deletes, ['thr_second']);
});

test('Codex: a login folder change during background cleanup stops deletion even on the still-running server', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  w.put('thr_open', { known: true });
  w.on.clean = () => { w.acc.home = path.join(w.acc.home, 'moved'); };
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [[], ['thr_open']]);
});

test('Codex: an incomplete search or a moved rollout is not proof of absence', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  const moved = w.put('thr_moved', { known: true });
  renameSync(moved, path.join(path.dirname(moved), 'rollout-2026-12-22T11-00-00-thr_moved.jsonl'));
  rmSync(w.put('thr_unknown'));
  const blocked = path.join(w.acc.home!, 'sessions', '2025');
  writeFileSync(blocked, 'not a directory'); // readdir fails even as root
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [[], ['thr_moved', 'thr_unknown']]);
  rmSync(blocked);
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [[], ['thr_moved', 'thr_unknown']]);
});

test('Codex: if the rollout goes during background cleanup, the second check forgets only the mark', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  const file = w.put('thr_open', { known: true });
  w.on.clean = () => rmSync(file);
  assert.equal(await w.codex.deleteSession(w.acc, 'thr_open', { before: NOW, folders: [w.workspace], free: () => true }), 'missing');
  assert.deepEqual([w.deletes, w.marks()], [[], []]);
});

test('Codex: a thread bound again, or written to, while its background commands are cleaned stays', async (t) => {
  const w = codexWorld(t);
  await w.serve(); // thr_open is loaded in the server
  for (const during of [() => { w.put('thr_open', { age: 0 }); }, () => w.bind('thr_open')]) {
    w.put('thr_open');
    let cleaned = 0;
    w.on.clean = () => { cleaned++; during(); };
    assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
    assert.deepEqual([cleaned, w.deletes, w.marks()], [1, [], ['thr_open']]);
  }
});

const HELD = 'cannot delete thread thr_parent: forked history still references it'; // Codex 0.180.0, seen on 23.12.2026

test('Codex: a parent that a fork still reads is refused, the fork behind it goes, and the parent in the next sweep', async (t) => {
  const w = codexWorld(t);
  w.put('thr_parent', { mark: 40 });
  w.put('thr_fork');
  await w.serve();
  w.on.answer = (ref) => (ref === 'thr_parent' && w.marks().includes('thr_fork') ? { code: -32600, message: HELD } : undefined);
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([w.deletes.splice(0), w.marks()], [['thr_parent', 'thr_fork'], ['thr_parent']]);
  assert.deepEqual(w.logged.map((line) => line.message), ['old engine sessions deleted'], 'a refusal is normal: no warning');
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 1, failed: 0 });
  assert.deepEqual([w.deletes, w.marks()], [['thr_parent'], []]);
  w.on.answer = () => ({ code: -32600, message: HELD });
  await assert.rejects(w.codex.deleteSession(w.acc, 'thr_parent'), /still references it/, 'a person who asked for it hears of it');
});

test('Codex: any other refusal is counted and logged and the sweep goes on; only a server that does not answer ends it', async (t) => {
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
    const asked = code === SILENT ? ['thr_first'] : ['thr_first', 'thr_second'];
    assert.deepEqual([await w.sweep.sweep('codex'), w.deletes.splice(0), w.marks().length], [{ deleted: 0, failed: asked.length }, asked, 2], message);
    assert.deepEqual(w.logged.map((line) => line.message), ['old engine sessions not deleted'], message);
    w.on.answer = () => undefined;
    assert.deepEqual([await w.sweep.sweep('codex'), w.deletes], [{ deleted: 2, failed: 0 }, ['thr_first', 'thr_second']], message);
  }
  assert.equal(threadHeld(new RpcError(-32600, HELD)), true);
  assert.equal(threadHeld(new RpcError(-32600, 'thread thr_a already has an active writer')), true);
  assert.equal(threadHeld(new RpcError(-32600, 'cannot delete thread while attached thread thr_b exists; delete the attached thread first')), true);
  assert.equal(threadHeld(new RpcError(-32600, 'no rollout found for thread id thr_a')), false, 'gone, not held');
});

/** Always the same row of numbers. */
const seeded = () => { let at = 1; return () => (at = (at * 48271) % 2147483647) / 2147483647; };

/** Threads that are due, and a server that needs 1.1 s for each answer: 19 fit into one sweep. */
function slow(t: TestContext) {
  const w = codexWorld(t);
  const small = (ref: string) => JSON.stringify({ type: 'session_meta', payload: { id: ref, cwd: w.workspace } });
  const due = (name: string, mark: number, count = 20) => { for (let i = 0; i < count; i++) w.put(`${name}_${i}`, { mark, first: small(`${name}_${i}`) }); };
  const held = (is: (ref: string) => boolean) => { w.on.answer = (ref) => { w.clock.at += 1100; return is(ref) ? { code: -32600, message: HELD } : undefined; }; };
  return { ...w, due, held };
}

test('Codex: a timeout draws just one candidate; another thread goes first next time on that account', async (t) => {
  const w = slow(t);
  w.due('thr_slow', 40, 1);
  w.due('thr_other', 30);
  w.put('thr_bound', { mark: 50 });
  w.bind('thr_bound');
  await w.serve();
  let draws = 0;
  const sweep = w.start(() => { draws++; return 0; });
  w.on.answer = () => ({ code: -32000, message: 'codex did not answer thread/delete' });
  assert.deepEqual(await sweep.sweep('codex', w.acc.id), { deleted: 0, failed: 1 });
  assert.deepEqual([draws, w.deletes, w.marks().length], [1, ['thr_slow_0'], 22]);
  w.on.answer = () => undefined;
  assert.deepEqual(await sweep.sweep('codex', w.acc.id), { deleted: 21, failed: 0 });
  assert.match(w.deletes[1]!, /^thr_other_/);
  assert.equal(w.deletes.filter((ref) => ref === 'thr_slow_0').length, 2);
  assert.deepEqual(w.marks(), ['thr_bound']);
});

test('Codex: a sweep ends after its time', async (t) => {
  const w = slow(t);
  w.due('thr_new', 30);
  await w.serve();
  w.held(() => false);
  assert.deepEqual([await w.sweep.sweep('codex'), w.marks().length], [{ deleted: Math.ceil(SWEEP_MS / 1100), failed: 0 }, 1]);
});

test('Codex: more held parents than one sweep can ask for do not keep their forks from going, also with one sweep per app start', async (t) => {
  const w = slow(t);
  w.due('thr_parent', 40);
  w.due('thr_fork', 30);
  await w.serve();
  w.held((ref) => w.marks().includes(ref.replace('parent', 'fork')) && ref.startsWith('thr_parent'));
  const random = seeded();
  let rounds = 0;
  while (w.marks().length && rounds < 20) { rounds++; await w.start(random).sweep('codex'); }
  assert.deepEqual(w.marks(), [], `after ${rounds} app starts`);
});

test('Codex: a parent held once goes after its fork, although every sweep finds more new threads than it can delete', async (t) => {
  const w = slow(t);
  w.due('thr_parent', 40, 1);
  await w.serve();
  const sweep = w.start(seeded());
  w.held(() => true);
  assert.deepEqual([await sweep.sweep('codex'), w.marks()], [{ deleted: 0, failed: 0 }, ['thr_parent_0']]);
  w.held(() => false); // its fork is gone
  let rounds = 0;
  while (w.marks().includes('thr_parent_0') && rounds < 10) { w.due(`thr_new${rounds++}`, 30); await sweep.sweep('codex'); }
  assert.ok(!w.marks().includes('thr_parent_0'), `after ${rounds} sweeps`);
});

test('Codex: only the recorded worktree and not a neighbouring folder after both closed', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  const part = path.join(w.workspace, '.worktrees', 'repo', 'part');
  const stale = { before: NOW, folders: [w.workspace], worktrees: [part], free: () => true };
  w.put('thr_part', { cwd: part });
  w.put('thr_other', { cwd: part + '-2' });
  assert.equal(await w.codex.deleteSession(w.acc, 'thr_part', stale), 'deleted');
  assert.equal(await w.codex.deleteSession(w.acc, 'thr_other', stale), 'kept');
  assert.deepEqual(w.deletes, ['thr_part']);
});

test('Codex: a dangling sessions link is not a missing folder', async (t) => {
  const w = codexWorld(t);
  await w.serve();
  w.put('thr_away', { known: true });
  const dir = path.join(w.acc.home!, 'sessions');
  renameSync(dir, dir + '-away');
  symlinkSync(dir + '-offline', dir, 'junction');
  await w.sweep.sweep('codex');
  assert.deepEqual(w.marks(), ['thr_away']);
  rmSync(dir);
  await w.sweep.sweep('codex');
  assert.deepEqual(w.marks(), []);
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
