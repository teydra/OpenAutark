// 2.1.204 (23.12.2026): Autark ends in the middle of a person's Stop, of one turn or of all agent work. Whatever was kept by then,
// the next start ends the rest: no turn, task or cloud job that was stopped goes on by itself, also not after the Resume.
// Every state the data can be in is tried: a copy is taken after each write from the press to the end of the turn, and
// Autark starts on each copy (integration/world.ts, the real latch, dispatcher, task service, wake queue and cloud jobs).
// Owns: these assertions. Never: a real engine or cloud machine; the parts of a split: cloud/stop-all.test.ts.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { bindWorkStop, unfinishedStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { createCloud, stopCloud } from '../../../src/runtime/compose/cloud.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { TaskOwnership } from '../../../src/runtime/tasks/ownership.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { agent } from '../chat/harness.ts';
import { FakeMachine, machineRow } from '../cloud/fake.ts';
import { HeldClock, textOf, tick } from '../cloud/part-world.ts';
import { boot, type Brain, type World } from '../integration/world.ts';

/** Autark on `db`, put together in the order of compose/services.ts and main.ts. */
function autark(brain: Brain, folder: string, db?: Db, clock?: World['clock']) {
  const w = boot({ agents: [agent('ag_one', 'Mira'), agent('ag_two', 'Noah')], brain, ...(db ? { db } : {}), ...(clock ? { clock } : {}) });
  const settings = w.services.settings.get();
  w.services.settings.get = () => ({ ...settings, routing: { ...settings.routing, allowPaidFallback: true } }); // the world's one account is a paid one
  Object.assign(w.services.paths, { workspace: folder, data: folder, temp: folder, accounts: folder, resources: folder });
  const kv = new KvRepo(w.db);
  if (!db) kv.set('cloud.machines', 'cm_one', machineRow(), 0);
  const stop = new WorkStop({ services: () => w.services });
  bindWorkStop(w.services, stop);
  stop.restore();
  const time = new HeldClock();
  const machine = new FakeMachine(time);
  machine.plan = () => ({ ms: 5 * 60_000, exit: 0, output: 'all tests passed\n' });
  time.held = () => kv.list<CloudJob>('cloud.jobs').some(({ value }) => value.state === 'running' && !value.stopping);
  createCloud(w.services, { supervisor: {} as never, finder: { find: async () => null }, channel: machine, clock: time });
  const off = (w.services.ownership as TaskOwnership).start();
  let over = false;
  return {
    w, stop, machine,
    jobs: () => w.services.cloud!.jobs.list(),
    /** The process is gone: nothing here does anything any more. */
    end: async () => { if (over) return; over = true; stopCloud(w.services); time.go(); off(); w.crash(); for (let i = 0; i < 8; i++) await tick(); w.db.close(); },
  };
}
type Autark = ReturnType<typeof autark>;

/** Mira works on her task, with one cloud job that runs and one behind it; Noah answers in a chat. */
async function working(t: TestContext) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'stop-crash-'));
  const all: Autark[] = [];
  t.after(async () => { for (const each of all) await each.end(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); });
  const one = autark(async (turn) => {
    for (const name of turn.agentId === 'ag_one' ? ['Tests', 'Build'] : []) {
      const ctx = { agent: { id: turn.agentId }, conversationId: turn.taskId, taskId: turn.taskId, runId: turn.runId, signal: new AbortController().signal, services: turn.services };
      assert.match(textOf(await cloudTools[0].run({ script: 'npm test', name }, ctx as unknown as ToolContext) as never), /^Job cj_/);
    }
    return { hang: true };
  }, folder);
  all.push(one);
  one.w.start();
  const task = one.w.tasks.create({ title: 'Build the page', assigneeKind: 'agent', assigneeId: 'ag_one', createdBy: 'human' });
  const chat = one.w.chats.create({ agentIds: ['ag_two'], createdBy: 'human' });
  one.w.chats.send({ conversationId: chat.id, authorId: 'human', body: 'What is new?' });
  const jobsAre = () => ['Tests', 'Build'].map((name) => one.jobs().find((job) => job.name === name)?.state);
  for (let i = 0; i < 400 && !(jobsAre().join() === 'running,queued' && one.w.turns.length === 2); i++) await tick();
  assert.deepEqual([one.w.turns.length, jobsAre()], [2, ['running', 'queued']]);

  const copies: string[] = [];
  /** The data as it is now: what a start finds when Autark ends at this moment. */
  const copy = () => {
    const file = path.join(folder, `after-${copies.length + 1}.db`);
    one.w.db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
    copies.push(file);
    return file;
  };
  /** From now on: such a copy after each write that is kept. */
  const copyEach = () => {
    const { db } = one.w;
    let depth = 0;
    const run = db.run.bind(db);
    const tx = db.tx.bind(db);
    t.mock.method(db, 'run', (...given: Parameters<Db['run']>) => { const out = run(...given); if (out.changes && !depth) copy(); return out; });
    t.mock.method(db, 'tx', (fn: () => unknown) => { depth++; try { return tx(fn); } finally { depth--; if (!depth) copy(); } });
  };
  /** Autark starts on that copy: by itself first (`held`: the turns until then), and then the person lets agents work again
   *  when all work was stopped. */
  const startOn = async (file: string, meanwhile: (next: Autark) => void = () => {}) => {
    const next = autark(async () => ({ hang: true }), folder, new Db(file), one.w.clock);
    all.push(next);
    const { runs } = next.w.start();
    await next.w.settle(16);
    const held = next.w.turns.length;
    meanwhile(next);
    if (next.stop.stopped) next.stop.resume();
    await next.w.settle(16);
    for (let i = 0; i < 400 && next.jobs().some((job) => job.state !== 'stopped'); i++) await tick();
    return { next, held, runs };
  };
  const state = (w: World) => { const now = w.tasks.get(task.id)!; return isPaused(now) ? 'paused' : now.status; };
  /** The person's Stop of Mira's turn, as the Stop button of its chat gives it. */
  const interrupt = () => { const run = one.w.dispatcher.activity().find((item) => item.agentId === 'ag_one')!; void one.w.dispatcher.interrupt(run.agentId, run.conversationId); };
  const left = (next: Autark) => ({ turns: next.w.turns.map((turn) => turn.agentId), task: state(next.w), jobs: next.jobs().map((job) => job.state), ran: [...next.machine.ran] });
  return { one, task, copies, copy, copyEach, startOn, state, interrupt, left };
}

const STOPPED = { turns: [], task: 'paused', jobs: ['stopped', 'stopped'], ran: [] };

for (const press of ['"Stop all"', 'the Stop of one turn'] as const) {
  test(`wherever Autark ends in ${press}, nothing of what it stops goes on after the next start`, async (t) => {
    const at = await working(t);
    at.copyEach();
    if (press === '"Stop all"') at.one.stop.stop(); else at.interrupt();
    const pressed = at.copies.length;
    await at.one.w.settle(16);
    t.mock.restoreAll();
    assert.ok(pressed >= 5 && at.copies.length > pressed, `the press keeps several things one after the other (${pressed}), and the turn ends after it (${at.copies.length})`);
    const goesOn = press === '"Stop all"' ? [] : ['ag_two']; // nobody stopped Noah's turn
    const wrong: unknown[] = [];
    for (const [index, file] of at.copies.entries()) {
      const { next, held } = await at.startOn(file);
      const left = at.left(next);
      try { assert.deepEqual([held, left, unfinishedStop(next.w.services)], [goesOn.length, { ...STOPPED, turns: goesOn }, undefined]); } catch { wrong.push({ after: index + 1, held, ...left }); }
      await next.end();
    }
    assert.deepEqual(wrong, [], `Autark ended after one of ${at.copies.length} writes, ${pressed} of them at the press`);
  });
}

test('the start counts the turns an interrupted "Stop all" ended, and the task goes on when the person says so', async (t) => {
  const at = await working(t);
  at.copyEach();
  at.one.stop.stop();
  t.mock.restoreAll();
  const { next, runs } = await at.startOn(at.copies[0], (now) => { // the first write is the stop itself
    assert.deepEqual([now.stop.current().stopped, now.stop.current().stoppedRuns], [true, 2]);
    assert.equal(at.state(now.w), 'paused', 'before the Resume');
  });
  assert.deepEqual(runs.runIds, [], 'none is taken up as interrupted');
  next.w.tasks.resume(at.task.id, 'human');
  await next.w.settle(16);
  assert.deepEqual([at.state(next.w), next.w.turns.map((turn) => turn.agentId)], ['open', ['ag_one']]);
});

test('a "Stop all" that had finished pauses nothing again: a task the person took up since goes on after the Resume', async (t) => {
  const at = await working(t);
  at.one.stop.stop();
  await at.one.w.settle(16);
  at.one.w.tasks.resume(at.task.id, 'human');
  const { next, held } = await at.startOn(at.copy());
  assert.deepEqual([held, at.state(next.w), next.w.turns.map((turn) => turn.agentId)], [0, 'open', ['ag_one']]);
});

test('a task the person took up again right after its Stop stays open when Autark ends before that turn has ended', async (t) => {
  const at = await working(t);
  at.interrupt();
  at.one.w.tasks.resume(at.task.id, 'human');
  assert.equal(at.one.w.dispatcher.activity().length, 2, 'no turn has ended yet');
  const { next } = await at.startOn(at.copy());
  assert.deepEqual([at.state(next.w), next.w.turns.map((turn) => turn.agentId).sort()], ['open', ['ag_one', 'ag_two']]);
});

test('a pause that fails at the press is tried again when the turn ends', async (t) => {
  const at = await working(t);
  const cancel = t.mock.method(at.one.w.services.wakes, 'cancel', () => { throw new Error('the disk is full'); }, { times: 1 });
  at.interrupt();
  assert.deepEqual([cancel.mock.callCount(), at.state(at.one.w)], [1, 'open'], 'the pause is kept whole or not at all');
  await at.one.w.settle(16);
  assert.equal(at.state(at.one.w), 'paused');
});

test('a pause that fails at the press, and Autark ends before the turn has ended: the next start pauses the task', async (t) => {
  const at = await working(t);
  t.mock.method(at.one.w.services.wakes, 'cancel', () => { throw new Error('the disk is full'); });
  at.interrupt();
  assert.equal(at.state(at.one.w), 'open');
  const { next } = await at.startOn(at.copy());
  assert.deepEqual(at.left(next), { ...STOPPED, turns: ['ag_two'] });
});
