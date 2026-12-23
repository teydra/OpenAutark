// 6.1.17 (23.12.2026): old Codex threads leave the disk over an app-server that runs (agents/session-sweep.ts, CodexEngine.deleteSession,
// engines/codex/stale.ts), and what Codex answers decides how the sweep goes on: a refusal about one thread, or a server that does
// not answer. The other rules: session-sweep.test.ts. Real files in a temp folder, the real engine over a scripted app-server.
// Owns: these assertions only. Never a real login or rollout.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
  const sweep = new SessionSweep({ db, clock: clock as any, log, device: () => 'dev_self', accounts: () => [acc], folders: () => [workspace], copy: () => undefined, engine: () => codex });
  const serve = async () => assert.equal((await codex.run(turnInput({ account: acc }).input)).stop, 'done');
  return { acc, workspace, other, codex, clock, logged, on, deletes, calls, put, bind, marks, sweep, serve };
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

test('Codex: a thread of another folder stays, and one whose rollout is missing or does not say its folder', async (t) => {
  const w = codexWorld(t);
  w.put('thr_other', { cwd: w.other });
  w.put('thr_broken', { first: '{broken' });
  w.put('thr_no_cwd', { first: '{"type":"session_meta","payload":{"id":"thr_no_cwd"}}' });
  w.put('thr_foreign', { first: JSON.stringify({ type: 'session_meta', payload: { id: 'thr_else', cwd: w.workspace } }) });
  rmSync(w.put('thr_gone'));
  rmSync(w.put('thr_gone_known', { known: true }));
  await w.serve();
  assert.deepEqual(await w.sweep.sweep('codex'), { deleted: 0, failed: 0 });
  assert.deepEqual([w.deletes, w.marks().length], [[], 6]);
  const stale = { before: NOW, folders: [w.workspace], free: () => true };
  w.put('thr_mine');
  assert.equal(await w.codex.deleteSession({ ...w.acc, detected: true }, 'thr_mine', stale), 'kept');
  assert.equal(await w.codex.deleteSession({ ...w.acc, home: undefined }, 'thr_mine', stale), 'kept');
  assert.deepEqual(w.deletes, []);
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

test('Codex: anything but a refusal of that one thread ends the sweep; the next one begins with the others', async (t) => {
  const answers: [number, string][] = [
    [-32000, 'codex did not answer thread/delete'],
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
    assert.deepEqual([await w.sweep.sweep('codex'), w.deletes.splice(0), w.marks().length], [{ deleted: 0, failed: 1 }, ['thr_first'], 2], message);
    w.on.answer = () => undefined;
    assert.deepEqual([await w.sweep.sweep('codex'), w.deletes], [{ deleted: 2, failed: 0 }, ['thr_second', 'thr_first']], message);
  }
  assert.equal(threadHeld(new RpcError(-32600, HELD)), true);
  assert.equal(threadHeld(new RpcError(-32600, 'thread thr_a already has an active writer')), true);
  assert.equal(threadHeld(new RpcError(-32600, 'no rollout found for thread id thr_a')), false, 'gone, not held');
});

test('Codex: a sweep ends after its time, and the next one goes on with those not tried yet', async (t) => {
  const w = codexWorld(t);
  w.put('thr_a', { mark: 50 });
  w.put('thr_b', { mark: 40 });
  w.put('thr_c');
  await w.serve();
  w.on.answer = (ref) => {
    w.clock.at += SWEEP_MS / 2;
    return ref === 'thr_c' ? undefined : { code: -32600, message: HELD };
  };
  const tried: string[][] = [];
  for (let i = 0; i < 3; i++) {
    await w.sweep.sweep('codex');
    tried.push(w.deletes.splice(0));
  }
  assert.deepEqual([tried, w.marks()], [[['thr_a', 'thr_b'], ['thr_c', 'thr_a'], ['thr_b', 'thr_a']], ['thr_a', 'thr_b']]);
});
