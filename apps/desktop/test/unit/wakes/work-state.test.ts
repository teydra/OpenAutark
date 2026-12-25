// 23.12.2026 (12.1.3) the work state (runtime/wakes/work-state.ts), on a real database with the real dispatcher, clock and stop steps:
// - open: a running turn, a due wake, a queued part, a background command; not a held wake, a paused agent, one whose work
//   runs on another PC, or a device on which agents may not work (its due time stays); a task gone silent, until its owner
//   was reminded (24.12.2026); nor a part that rests in the chat where it stays, until something is there for it (25.12.2026);
// - a device that was removed from the company: nothing open and nothing due, until it is let in again (12.1.6); so it is when
//   the removal comes while the company ends itself to rest, and then nothing starts it again;
// - work that waits for a usage limit is due when the limit ends;
// - a stop that cuts a turn leaves open: true, and so does a kill; the next start writes what the database says;
// - a stop writes a last word once nothing from outside can arrive any more: what came in since the first one (24.12.2026);
// - new work is written at once, the rest once a moment later, nothing when nothing changed; a failed write is tried again.
// Owns: these assertions only.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { companyLaunchMode } from '../../../src/main/launcher-companies.ts';
import { RunStateMarks, beginLaunch, readNeed, readRunState } from '../../../src/main/launcher.ts';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { runStopSteps, stopSteps } from '../../../src/runtime/compose/lifecycle.ts';
import type { Core } from '../../../src/runtime/compose/services.ts';
import type { Network } from '../../../src/runtime/compose/network.ts';
import { Journal, recordShutdownRuns } from '../../../src/runtime/runs/journal.ts';
import { clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { beginStay, callStay, noteStay, ring, startStay, turnRead } from '../../../src/runtime/splits/stays.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { SplitRepo } from '../../../src/runtime/store/splits.ts';
import { QUIET_MS } from '../../../src/runtime/tasks/ownership.ts';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import { HELD_MS } from '../../../src/runtime/cloud/jobs.ts';
import { HELD_AT } from '../../../src/runtime/wakes/queue.ts';
import { WorkStateFile } from '../../../src/runtime/wakes/work-state.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import type { WorkState } from '../../../src/shared/model/launch.ts';
import type { Split, SplitGroup } from '../../../src/shared/model/splits.ts';
import { agent, FakeTimers } from '../chat/harness.ts';
import { offline } from '../cloud/fake.ts';
import { world as cloudWorld } from '../cloud/line-world.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { tempDir } from '../store/helpers.ts';

const MIN = 60_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

const pc = (id: string, extra: object = {}) => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra,
}) as unknown as Parameters<DevicesRepo['upsert']>[0];

/** The runtime's parts as compose/services.ts wires them; `boot()` starts them, `texts` are the writes. */
function world(options: { write?: (file: string, text: string) => Promise<void> } = {}) {
  const h = setup();
  const dir = tempDir();
  cleanups.push(dir.cleanup);
  const devices = new DevicesRepo(h.db);
  devices.upsert(pc('dev_here', { self: true }));
  devices.upsert(pc('dev_other'));
  h.org.add(agent('ag_a', 'Ada'));
  bindWorkStop(h.services, new WorkStop({ services: () => h.services }));
  const timers = new FakeTimers();
  const texts: WorkState[] = [];
  const work = new WorkStateFile(h.services, dir.dir, {
    timers, write: options.write && (async (file, text) => { texts.push(JSON.parse(text) as WorkState); await options.write!(file, text); }),
  });
  const clock = new RuntimeClock(h.services, { timers: new FakeTimers(), nextDue: { report: (at) => work.report(at) } });
  cleanups.push(() => clock.stop(), () => work.stop());
  return {
    ...h, work, texts, moment: timers, due: clock,
    now: () => h.clock.now(),
    /** The clock's start, then the dispatcher's, as main.ts does. */
    boot: async (dispatcher = true) => { clock.start(); if (dispatcher) h.dispatcher.start(); clock.arm(); await flush(); await work.flush(); },
    /** What a helper beside the closed app reads now. */
    read: async () => { await flush(); await work.flush(); return JSON.parse(readFileSync(work.file, 'utf8')) as WorkState; },
    /** The bundled write's moment is over. */
    later: async () => { await flush(); if (timers.pending.length) timers.fire(); await flush(); await work.flush(); },
  };
}
const kept = () => ({ write: async () => {} });
const word = ({ open, next }: WorkState) => ({ open, next });

test('now() says what holds this moment, before the bundled write does (compose/rest-readiness.ts asks it)', async () => {
  const w = world();
  await w.boot();
  assert.deepEqual(w.work.now(), { open: false, next: null });
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() + 5 * MIN });
  assert.deepEqual(w.work.now(), { open: false, next: w.now() + 5 * MIN });
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  assert.equal(w.work.now()?.open, true);
});

test('the start writes the file; a due wake opens it at once, the turn keeps it open, its end closes it a moment later', async () => {
  const w = world();
  await w.boot();
  assert.deepEqual(await w.read(), { v: 1, at: w.now(), open: false, next: null });

  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  assert.deepEqual(word(await w.read()), { open: true, next: null });
  assert.equal(w.executor.calls.length, 1, 'the turn runs');
  await w.later();
  assert.equal((await w.read()).open, true, 'its wake is claimed and still counts');

  w.executor.last().finish();
  await flush();
  assert.equal((await w.read()).open, true, 'the next turn could start right away');
  await w.later();
  assert.deepEqual(word(await w.read()), { open: false, next: null });
  assert.ok(!existsSync(`${w.work.file}.tmp`));
});

test('a later wake is the next one, a held wake is nothing, a run without a wake is open', async () => {
  const w = world();
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() + 5 * MIN });
  w.org.add(agent('ag_b', 'Bo'));
  w.wakes.wake({ agentId: 'ag_b', reason: 'task', dueAt: HELD_AT });
  await w.boot();
  assert.deepEqual(word(await w.read()), { open: false, next: w.now() + 5 * MIN });

  const runs = new Journal({ db: w.db, bus: w.bus, clock: w.services.clock });
  runs.start({ id: 'run_1', agentId: 'ag_a', trigger: 'task' });
  assert.equal((await w.read()).open, true);
  runs.finish('run_1', { status: 'done' });
  await w.later();
  assert.equal((await w.read()).open, false);
});

test('due work of a paused agent, or of one whose work runs on another PC, is not open here', async () => {
  const w = world();
  w.org.add(agent('ag_far', 'Far', { deviceId: 'dev_other' }));
  w.org.setPaused('ag_a', true);
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  w.wakes.wake({ agentId: 'ag_far', reason: 'task', dueAt: w.now() });
  await w.boot();
  await w.later();
  assert.equal((await w.read()).open, false);
  assert.equal(w.executor.calls.length, 0, 'the dispatcher starts neither: the same rule');

  w.org.setPaused('ag_a', false);
  assert.equal((await w.read()).open, true);
});

test('agents off on this device: not open, the due time stays; on again: open', async () => {
  const w = world();
  const agentsMayWork = (may: boolean) => {
    w.db.run('UPDATE devices SET comm_only = ? WHERE id = ?', [may ? 0 : 1, 'dev_here']);
    w.bus.emit('numbers.changed', { list: 'devices' } as Parameters<typeof w.bus.emit<'numbers.changed'>>[1]);
  };
  w.org.add(agent('ag_b', 'Bo'));
  const runs = new Journal({ db: w.db, bus: w.bus, clock: w.services.clock });
  runs.start({ id: 'run_cut', agentId: 'ag_b', trigger: 'task' }); // cut off by the last stop
  recordShutdownRuns(w.services, ['run_cut']);
  runs.finish('run_cut', { status: 'interrupted' });
  agentsMayWork(false);
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() }); // queued
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', taskId: 'tk_later', dueAt: w.now() + 5 * MIN });
  await w.boot(false); // without the dispatcher's start, which takes the cut turn off the list
  await w.later();
  assert.deepEqual(word(await w.read()), { open: false, next: w.now() + 5 * MIN });

  agentsMayWork(true);
  assert.deepEqual(word(await w.read()), { open: true, next: w.now() + 5 * MIN });
  agentsMayWork(false);
  await w.later();
  assert.deepEqual(word(await w.read()), { open: false, next: w.now() + 5 * MIN });
});

test('this device was removed from the company: nothing open and nothing due, so nothing starts it; let in again: as before', async () => {
  const w = world();
  new DevicesRepo(w.db).upsert(pc('dev_here', { self: true, publicKey: 'key_here' }));
  const told = () => w.bus.emit('numbers.changed', { list: 'devices' } as Parameters<typeof w.bus.emit<'numbers.changed'>>[1]);
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', taskId: 'tk_later', dueAt: w.now() + 5 * MIN });
  await w.boot(false);
  assert.deepEqual(word(await w.read()), { open: true, next: w.now() + 5 * MIN });

  setRemovedHere(w.db, { key: 'key_here', at: 1, by: 'key_other' }, w.now());
  told();
  await w.later();
  const { at: _at, ...removed } = await w.read();
  assert.deepEqual(removed, { v: 1, open: false, next: null, removed: true }, 'the launcher reads the mark here ("Keep agents running")');

  clearRemovedHere(w.db);
  told();
  await w.later();
  const back = await w.read();
  assert.deepEqual(word(back), { open: true, next: w.now() + 5 * MIN });
  assert.equal('removed' in back, false);
});

for (const taken of [false, true]) {
  test(`at rest, "Keep agents running" on: ${taken ? 'removed from the company while it went there, nothing starts it again' : 'its due time starts it'}`, async () => {
    const w = world(), dir = path.dirname(w.work.file), due = w.now() + 5 * 60 * MIN;
    writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ preferences: { openAtLogin: true } }));
    new DevicesRepo(w.db).upsert(pc('dev_here', { self: true, publicKey: 'key_here' }));
    w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: due });
    await w.boot(false);
    if (taken) setRemovedHere(w.db, { key: 'key_here', at: 1, by: 'key_other' }, w.now()); // after the last look: nothing has told the file yet
    new RunStateMarks(dir, undefined, () => w.now()).quit('rest');
    const steps = stopSteps({ services: w.services, dispatcher: w.dispatcher, workState: w.work } as unknown as Core, new Proxy({}, { get: () => undefined }) as unknown as Network);
    await steps[0]!.run(); // the work state
    const { at: _at, ...said } = await w.read();
    assert.deepEqual(said, taken ? { v: 1, open: false, next: null, removed: true } : { v: 1, open: false, next: due });
    assert.equal(readRunState(dir)?.by, 'rest');

    const mode = companyLaunchMode(path.join(dir, 'companies'), dir), before = w.now() - 60 * MIN, now = due + MIN;
    assert.equal(mode, taken ? 'wake' : 'login');
    assert.equal(readNeed(dir, w.now(), before)?.at, taken ? undefined : due, 'what the wake helper goes by');
    for (const [session, bootAt] of [['the same session', before], ['after a restart of the PC', now - MIN]] as const) {
      assert.equal(beginLaunch({ dataDir: dir, source: 'task', mode, now, bootAt, pid: 1 }).start, !taken, session);
    }
    assert.equal(beginLaunch({ dataDir: dir, source: 'person', mode, now, bootAt: before, pid: 1 }).start, true, 'by hand it opens');
  });
}

test("the person's emergency stop: what waits is not open until Resume", async () => {
  const w = world();
  const stop = new WorkStop({ services: () => w.services });
  bindWorkStop(w.services, stop);
  await w.boot();
  stop.stop();
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  await w.later();
  assert.equal((await w.read()).open, false);
  stop.resume();
  assert.equal((await w.read()).open, true);
});

test('work that waits for a usage limit is due when the limit ends; a rejected key waits for the person', async () => {
  const w = world();
  let held: object | undefined = { why: 'limit', taskIds: [], until: w.now() + 30 * MIN - 1 };
  w.services.dispatcher = { activity: () => [], heldWork: () => held } as unknown as typeof w.services.dispatcher;
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  await w.boot(false);
  assert.deepEqual(word(await w.read()), { open: false, next: w.now() + 30 * MIN });
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', taskId: 'tk_soon', dueAt: w.now() + 5 * MIN });
  await w.later();
  assert.equal((await w.read()).next, w.now() + 5 * MIN, 'the earlier of the two');
  held = { why: 'key', taskIds: [], keyRefused: true };
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false);
  held = undefined;
  w.bus.emit('agent.activity', { active: [] });
  assert.equal((await w.read()).open, true, 'an account can run it again');
});

test('a queued part is open while its split runs and its task is not paused; a cloud job and a background command until they end', async () => {
  const w = world();
  w.db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_a', 'Ada', '{}', 'human', 0, 0)`); // a group's row needs its agent's
  const splits = new SplitRepo(w.db);
  splits.saveGroup({ id: 'sg_1', agentId: 'ag_a', parentRunId: 'run_p', thread: 'chat', goal: 'x', ultra: false, status: 'running', parts: 1, createdAt: 0 } as SplitGroup);
  splits.saveSplit({ id: 'sp_1', groupId: 'sg_1', agentId: 'ag_a', idx: 1, of: 1, title: 'Part', brief: 'x', context: 'brief', after: [], worktree: false, status: 'queued', attempts: 0, createdAt: 0 } as Split);
  await w.boot(false);
  assert.equal((await w.read()).open, true);
  const tasks = w.services.tasks;
  w.db.run("UPDATE split_groups SET task_id = 'tk_1'");
  w.services.tasks = { get: () => ({ status: 'waiting', waitingOn: { on: 'paused' } }) } as unknown as typeof tasks;
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false, 'its task is paused');
  w.services.tasks = tasks;
  w.bus.emit('agent.activity', { active: [] });
  assert.equal((await w.read()).open, true);
  splits.updateGroup('sg_1', { status: 'settled' }); // all parts are back: the wake of its origin counts from here
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false);

  let stopping = false;
  w.services.cloud = { jobs: { open: () => [{ agentId: 'ag_a', stopping }], stands: () => false } } as unknown as typeof w.services.cloud;
  w.bus.emit('agent.activity', { active: [] });
  assert.equal((await w.read()).open, true, 'a job on a cloud machine');
  stopping = true;
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false);

  const kv = new KvRepo(w.db);
  kv.set('shell.background', 'bg_1', { agentId: 'ag_a', command: 'build' }, w.now());
  w.bus.emit('agent.activity', { active: [] });
  assert.equal((await w.read()).open, true);
  kv.delete('shell.background', 'bg_1');
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false);
});

test('a part that stays in a chat and rests there is not open; a new line, a note, a call back and word of its command are, and so is a turn that failed', async () => {
  const w = world();
  w.db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_a', 'Ada', '{}', 'human', 0, 0)`);
  const splits = new SplitRepo(w.db);
  splits.saveGroup({ id: 'sg_1', agentId: 'ag_a', parentRunId: 'run_p', thread: 'chat', goal: 'x', ultra: false, status: 'running', parts: 1, createdAt: 0 } as SplitGroup);
  splits.saveSplit({ id: 'sp_1', groupId: 'sg_1', agentId: 'ag_a', idx: 1, of: 1, title: 'Part', brief: 'x', context: 'brief', after: [], worktree: false, status: 'queued', attempts: 0, createdAt: 0 } as Split);
  const chat = w.chats.create({ agentIds: ['ag_a'], createdBy: 'human', title: 'Backups' }).id;
  const open = async () => { w.bus.emit('agent.activity', { active: [] }); await w.later(); return (await w.read()).open; };
  const reads = () => { startStay(w.services, 'sp_1'); return turnRead(w.services, 'sp_1', undefined, 'rests'); };

  beginStay(w.services, { splitId: 'sp_1', agentId: 'ag_a', conversationId: chat });
  await w.boot(false);
  assert.equal(await open(), true, 'its first turn is still to come');
  reads();
  assert.equal(await open(), false, 'it rests: nothing would go on at a start');

  w.chats.send({ conversationId: chat, authorId: 'human', authorKind: 'human', body: 'Did the backup run?', silent: true });
  ring(w.services, 'ag_a', chat);
  assert.equal(await open(), true, 'a line it has not read');
  reads();
  assert.equal(await open(), false);

  noteStay(w.services, 'sp_1', 'The disk is new.');
  assert.equal(await open(), true, 'a note');
  startStay(w.services, 'sp_1'); // the turn with it fails: no turnRead
  assert.equal(await open(), true, 'its turn failed, so it goes on with the same note');
  reads();
  assert.equal(await open(), false);

  const kv = new KvRepo(w.db);
  const command = { splitId: 'sp_1', id: 'bg_1', command: 'build' };
  kv.set('split.command', 'sp_1 bg_1', command, w.now());
  assert.equal(await open(), false, 'its command says nothing yet');
  kv.set('split.command', 'sp_1 bg_1', { ...command, note: 'bg_1 ended: exit 0' }, w.now());
  assert.equal(await open(), true, 'the end of its command');
  kv.delete('split.command', 'sp_1 bg_1');
  assert.equal(await open(), false);

  callStay(w.services, 'sp_1', false);
  assert.equal(await open(), true, 'called back: its last turn is to come');
});

/** An open task of Ada's that nothing will wake: the wake it was given with is gone, as after a turn that failed. */
function silentTask(w: ReturnType<typeof world>) {
  const task = w.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: 'ag_a', createdBy: 'human' });
  w.wakes.cancelTask(task.id);
  return task;
}

test('a task gone silent is open until its owner was reminded, because only a running company reminds (tasks/ownership.ts quietPass)', async () => {
  const w = world();
  await w.boot(false);
  const task = silentTask(w);
  await w.later();
  assert.deepEqual(word(await w.read()), { open: true, next: null }, 'from the start, not only once it was quiet long enough');
  w.clock.advance(QUIET_MS);
  assert.equal(w.work.now()?.open, true);
  assert.equal(w.ownership.quietPass(), 1);
  w.wakes.cancelTask(task.id); // the turn it woke ended without a trace
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false, 'once per quiet stretch: it keeps nobody awake for ever');
  w.clock.advance(MIN);
  w.tasks.update(task.id, { title: 'Write the notes again' }, 'human');
  w.wakes.cancelTask(task.id);
  await w.later();
  assert.equal((await w.read()).open, true, 'a new sign: a new quiet stretch');
});

test('a silent task that something wakes, or that its owner cannot go on with here, is not open', async () => {
  const w = world();
  w.org.add(agent('ag_far', 'Far', { deviceId: 'dev_other' }));
  await w.boot(false);
  const task = silentTask(w);
  const open = () => w.work.now()?.open;
  const set = (patch: object) => { w.tasks.update(task.id, patch as never, 'human'); w.wakes.cancelTask(task.id); };
  assert.equal(open(), true);

  w.org.setPaused('ag_a', true);
  assert.equal(open(), false, 'its owner is paused');
  w.org.setPaused('ag_a', false);
  const stop = new WorkStop({ services: () => w.services });
  bindWorkStop(w.services, stop);
  stop.stop();
  assert.equal(open(), false, 'agents may not work here');
  stop.resume();
  w.wakes.cancelTask(task.id);
  assert.equal(open(), true);

  set({ at: w.now() + 5 * MIN });
  assert.equal(open(), false, 'its time wakes it');
  set({ at: null });
  assert.equal(open(), true);
  set({ status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'which folder' } });
  assert.equal(open(), false, 'it waits on the person');
  set({ status: 'open' });
  const step = w.tasks.create({ title: 'Read them', parentId: task.id, assigneeKind: 'human', assigneeId: 'human', createdBy: 'human' });
  assert.equal(open(), false, 'an open to-do of it');
  w.tasks.finish(step.id, { status: 'done', summary: 'Read.' }, 'human');
  w.wakes.cancelTask(task.id);
  assert.equal(open(), true);

  w.db.run('UPDATE tasks SET updated_at = ? WHERE id = ?', [w.now() + 60 * MIN, task.id]);
  assert.equal(open(), false, 'a sign from a PC whose clock is ahead: no pass reminds of it, so it keeps nobody awake');
  w.db.run(`UPDATE tasks SET updated_at = ?, assignee_id = 'ag_far' WHERE id = ?`, [w.now(), task.id]);
  assert.equal(open(), false, 'its owner works on another PC');
});

test('the silent tasks are looked at once a moment, not at every line of a burst', async () => {
  const w = world();
  let asked = 0;
  w.services.ownership = { quietAhead: () => { asked++; return false; } } as unknown as typeof w.services.ownership;
  await w.boot(false);
  await w.later();
  asked = 0;
  for (let i = 0; i < 50; i++) w.bus.emit('agent.activity', { active: [] });
  assert.equal(asked, 0);
  await w.later();
  assert.equal(asked, 1);
});

test('a stop that cuts a turn leaves open: true, also when the cut turn still reports a normal end', async () => {
  const w = world();
  await w.boot();
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  await flush();
  const call = w.executor.last();
  const end = call.finish;
  call.finish = () => end({ status: 'done' }); // what the abort calls: its wake does not go back to the queue
  const steps = stopSteps({ services: w.services, dispatcher: w.dispatcher, workState: w.work } as unknown as Core, new Proxy({}, { get: () => undefined }) as unknown as Network);
  for (const step of steps.slice(0, 3)) await step.run(); // work state, restart pause, dispatcher
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal(call.done, true);
  assert.equal((await w.read()).open, true);
});

/** The stop as main.ts runs it, up to the work state's last word; `meanwhile` happens as the last connection closes. Most services are missing here, so their steps fail. */
async function ends(w: ReturnType<typeof world>, meanwhile: () => void = () => undefined) {
  const core = { services: w.services, dispatcher: w.services.dispatcher, workState: w.work, scheduler: w.due, mesh: { close: meanwhile } } as unknown as Core;
  const steps = stopSteps(core, new Proxy({}, { get: () => undefined }) as unknown as Network);
  const last = steps.findIndex(({ name }) => name === 'mesh') + 1;
  await runStopSteps(steps.slice(0, last + 1), w.services.log);
  return JSON.parse(readFileSync(w.work.file, 'utf8')) as WorkState;
}

test('what comes in while the company ends itself is in its last word: due work is open, a later time is the next one', async () => {
  const w = world(), dir = path.dirname(w.work.file);
  await w.boot();
  assert.deepEqual(word(await w.read()), { open: false, next: null });
  new RunStateMarks(dir, undefined, () => w.now()).quit('rest');
  assert.equal(readNeed(dir, w.now(), w.now() - 60 * MIN), undefined);
  const said = await ends(w, () => w.wakes.wake({ agentId: 'ag_a', reason: 'message', dueAt: w.now() }));
  assert.deepEqual(word(said), { open: true, next: null });
  assert.ok(readNeed(dir, w.now(), w.now() - 60 * MIN), 'the wake helper starts it again');

  const later = world();
  await later.boot();
  assert.deepEqual(word(await ends(later, () => later.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: later.now() + 90 * MIN }))), { open: false, next: later.now() + 90 * MIN });
});

test('the last word adds to the first one and never takes back; without news it writes nothing', async () => {
  const w = world(kept());
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() + 90 * MIN });
  await w.boot();
  const writes = w.texts.length;
  await w.work.stop();
  await w.due.stop();
  await w.work.last(w.due.earliest());
  assert.equal(w.texts.length, writes);

  const cut = world();
  await cut.boot(false);
  const kv = new KvRepo(cut.db);
  kv.set('shell.background', 'bg_1', { agentId: 'ag_a', command: 'build' }, cut.now());
  cut.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: cut.now() + 90 * MIN });
  const said = await ends(cut, () => { kv.delete('shell.background', 'bg_1'); cut.db.run('DELETE FROM wakes'); });
  assert.deepEqual(word(said), { open: true, next: cut.now() + 90 * MIN });
});

test('a time that passes while the company ends itself is due work then, and hides no later one', async () => {
  const w = world();
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', taskId: 'tk_soon', dueAt: w.now() + MIN });
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', taskId: 'tk_later', dueAt: w.now() + 90 * MIN });
  await w.boot();
  const later = w.now() + 90 * MIN;
  assert.deepEqual(word(await ends(w, () => w.clock.advance(2 * MIN))), { open: true, next: later });
});

test('work that waits for a limit or for the person still waits in the last word, although the dispatcher has forgotten it', async () => {
  for (const why of ['limit', 'key']) {
    const w = world(), until = w.now() + 30 * MIN;
    let held: object | undefined = why === 'limit' ? { why, taskIds: [], until } : { why, taskIds: [], keyRefused: true };
    w.services.dispatcher = { activity: () => [], heldWork: () => held, stop: () => { held = undefined; } } as unknown as typeof w.services.dispatcher;
    w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
    await w.boot(false);
    const said = { open: false, next: why === 'limit' ? until : null };
    assert.deepEqual(word(await w.read()), said);
    assert.deepEqual(word(await ends(w)), said, why);
  }
});

test('removed from the company while it ends itself: the last word says so', async () => {
  const w = world();
  new DevicesRepo(w.db).upsert(pc('dev_here', { self: true, publicKey: 'key_here' }));
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() + 90 * MIN });
  await w.boot(false);
  const { at: _at, ...said } = await ends(w, () => setRemovedHere(w.db, { key: 'key_here', at: 1, by: 'key_other' }, w.now()));
  assert.deepEqual(said, { v: 1, open: false, next: null, removed: true });
});

test('a start that failed before the clock ran leaves the file as it was', async () => {
  const w = world(kept());
  await w.work.stop();
  await w.work.last(w.now() + MIN);
  assert.deepEqual(w.texts, []);
});

test('a stop of the turns alone (an update that waits) keeps the cut turn open; the next start goes by the database', async () => {
  const w = world();
  const runs = new Journal({ db: w.db, bus: w.bus, clock: w.services.clock });
  await w.boot(false);
  runs.start({ id: 'run_1', agentId: 'ag_a', trigger: 'task' });
  recordShutdownRuns(w.services, ['run_1']);
  runs.finish('run_1', { status: 'interrupted' });
  await w.later();
  assert.equal((await w.read()).open, true);

  w.dispatcher.start(); // it takes the list back
  w.services.scheduler.arm();
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal((await w.read()).open, false);
});

test('a kill leaves the true word, and the start after it writes the file anew from the database', async () => {
  const w = world();
  await w.boot();
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  assert.equal((await w.read()).open, true); // killed now: nothing runs at the end, the file stays as it is

  w.db.run('DELETE FROM wakes');
  const again = new WorkStateFile(w.services, path.dirname(w.work.file), { timers: new FakeTimers() });
  again.report(undefined);
  await again.flush();
  assert.deepEqual(word(JSON.parse(readFileSync(w.work.file, 'utf8')) as WorkState), { open: false, next: null });
  await again.stop();
});

test('written only when it changed, and once for a turn that ends as the next one starts', async () => {
  const w = world(kept());
  w.org.add(agent('ag_b', 'Bo'));
  await w.boot();
  await w.later();
  assert.deepEqual(w.texts.map(word), [{ open: false, next: null }]);
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  await flush();
  w.executor.last().finish();
  await flush();
  w.wakes.wake({ agentId: 'ag_b', reason: 'task', dueAt: w.now() });
  await w.later();
  assert.deepEqual(w.texts.map((text) => text.open), [false, true], 'the moment between the two turns is not written');
  assert.equal(w.moment.pending.length, 0, 'and nothing keeps ticking');
  w.executor.last().finish();
  await w.later();
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() + MIN });
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', taskId: 'tk_2', dueAt: w.now() + 2 * MIN });
  await w.later();
  assert.deepEqual(w.texts.slice(2).map(word), [{ open: false, next: null }, { open: false, next: w.now() + MIN }]);
});

test('a failed write is logged and tried again at the next change', async () => {
  let fail = true;
  const w = world({ write: async () => { if (fail) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } });
  const warned: string[] = [];
  w.services.log = { ...w.services.log, warn: (message: string) => { warned.push(message); } } as typeof w.services.log;
  await w.boot();
  assert.ok(warned.includes('work state not written'), warned.join(', '));
  fail = false;
  w.texts.length = 0;
  w.wakes.wake({ agentId: 'ag_a', reason: 'task', dueAt: w.now() });
  await flush();
  assert.deepEqual(w.texts.map((text) => text.open), [true]);

  fail = true;
  w.executor.last().finish();
  await w.later();
  fail = false;
  w.bus.emit('agent.activity', { active: [] });
  await w.later();
  assert.equal(w.texts.at(-1)?.open, false);
});

test('a cloud job that waits for a switched-off plan is no work once only the person can free it; one that runs or is to stop is', async () => {
  const w = world();
  const cloud = cloudWorld();
  w.services.cloud = { jobs: cloud.jobs } as unknown as typeof w.services.cloud;
  w.org.add(agent('ag_one', 'One'));
  await w.boot(false);
  const open = async () => { w.bus.emit('agent.activity', { active: [] }); await w.later(); return (await w.read()).open; };
  cloud.turn('acc_one', 'off'); cloud.add('cj_a'); await cloud.clock.run(MIN);
  assert.equal(await open(), true, 'the plan may be back before anybody is told');
  await cloud.clock.run(HELD_MS);
  assert.deepEqual([cloud.held, await open()], [['cj_a'], false], 'only the person can free it');
  cloud.turn('acc_one', 'on'); await cloud.clock.run(1_000);
  assert.equal(await open(), true, 'it goes on');
  cloud.kv.set('cloud.jobs', 'cj_a', { ...cloud.jobs.get('cj_a')!, held: 1 }, cloud.clock.at);
  assert.equal(await open(), true, 'a mark that could not be taken back is of an earlier wait');

  const set = cloud.kv.set.bind(cloud.kv); let full = true;
  cloud.kv.set = (...row) => { if (full && row[0] === 'cloud.jobs' && (row[2] as CloudJob).stopping) throw new Error('disk full'); set(...row); };
  assert.throws(() => cloud.jobs.stopAll('Stop all'), /disk full/);
  assert.equal(await open(), true, 'its stop is still owed: the next start keeps it');
  full = false; cloud.at('cm_one').look = async () => { throw offline(); };
  cloud.jobs.retryStops();
  assert.deepEqual([cloud.jobs.get('cj_a')!.stopping, await open()], [true, false], 'its stop is kept: nobody waits for its end');
  cloud.jobs.close(); cloud.machines.close(); cloud.further.close();
});
