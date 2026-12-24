// 1.1.43 (23.12.2026): an agent dropped its to-do and went on in the same turn; it split itself, and every start and end of a
// turn on the dropped to-do ended the background commands of its parts, though they had started hours after the drop. A drop
// ends what ran when it came (tools/work-task.ts): what starts later goes on, until a later drop. A pause ends all of it.
// Owns: these assertions, for background commands, held ones and cloud jobs. Never: a real shell, a real cloud machine.

import { EventEmitter, getEventListeners } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { HeavyQueue } from '../../../src/runtime/agents/heavy-queue.ts';
import { CloudJobs } from '../../../src/runtime/cloud/jobs.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { SOFT_SECONDS } from '../../../src/runtime/tools/builtin/command-kinds.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { workTask } from '../../../src/runtime/tools/work-task.ts';
import { agent, harness } from '../chat/harness.ts';
import { jobRow, machineRow } from '../cloud/fake.ts';

/** A stored secret's handle, written so that this file can go to the cloud computer: no file with a whole one leaves this PC. */
const KEY_HANDLE = ['secret:', '//sec_one'].join('');

const said = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const ticks = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

function world(t: TestContext) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'dropped-'));
  const h = harness();
  h.org.add(agent('ag_one', 'Mira'));
  const off = h.ownership.start();
  const children: Array<{ ended: () => boolean; end: () => void }> = [];
  const exec = fileTools({
    shell: (_command, options) => {
      const child = new EventEmitter();
      const out = new PassThrough();
      let over = false;
      const end = () => { if (over) return; over = true; out.end(); setImmediate(() => child.emit('close', null)); };
      options.signal?.addEventListener('abort', end, { once: true }); // the real spawn ends the tree and closes
      children.push({ ended: () => over, end });
      return Object.assign(child, { stdout: out, stderr: null, kill: () => { end(); return true; } }) as never;
    },
  }).find((item) => item.name === 'shell.exec')!;
  t.after(async () => { children.forEach((child) => child.end()); await ticks(); off(); rmSync(data, { recursive: true, force: true, maxRetries: 5 }); });
  const task = h.tasks.create({ title: 'Build', assigneeKind: 'agent', assigneeId: 'ag_one', createdBy: 'ag_one' });
  const services = { ...h.services, paths: { workspace: process.cwd(), data }, secrets: { redact: (text: string) => text } };
  /** The agent's own turn on the task, or a part of a group that belongs to it. */
  const ctx = (byPart = false) => ({
    agent: { id: 'ag_one', name: 'Mira' }, runId: 'run_1', mode: 'manager', services, signal: new AbortController().signal, status: () => {},
    ...(byPart ? { split: { splitId: 'spl_one', parentTaskId: task.id } } : { taskId: task.id }),
  }) as unknown as ToolContext;
  const run = async (args: Record<string, unknown>, byPart?: boolean) => {
    const call = ctx(byPart);
    const pending = exec.run(args as never, call);
    pending.catch(() => {}); // a test reads its failure after the ticks
    await ticks();
    return { child: children.at(-1)!, pending, tied: () => getEventListeners(call.signal, 'abort').length };
  };
  const background = async (byPart?: boolean) => { const one = await run({ command: 'npm test', background: true }, byPart); await one.pending; return one.child; };
  let turns = 0;
  /** A turn on the task starts, and ends: each tells everyone the task again, as it does in the app ("Working"). */
  const turnOnIt = async () => {
    const told = h.of('task.upserted').length;
    h.bus.emit('agent.activity', { active: [{ agentId: 'ag_one', runId: `run_t${++turns}`, taskId: task.id, note: '', startedAt: 0 }] } as never);
    h.bus.emit('agent.activity', { active: [] });
    await ticks();
    assert.equal(h.of('task.upserted').length, told + 2, 'both ends of the turn told the task again');
  };
  const drop = async () => { h.clock.advance(60_000); h.tasks.finish(task.id, { status: 'dropped', summary: 'Not needed' }, 'ag_one'); await ticks(); };
  const reopen = () => { h.clock.advance(60_000); h.tasks.update(task.id, { status: 'open' }, 'human'); };
  return { h, task, ctx, children, run, background, turnOnIt, drop, reopen };
}

type World = ReturnType<typeof world>;

/** This PC is out of memory, so a heavy command waits; the returned call frees it. */
function memory(w: World): () => Promise<void> {
  let bytes = 0;
  let check = () => {};
  const heavyCommands = new HeavyQueue({ now: () => Date.now(), free: () => bytes, commit: () => undefined, others: () => [], tell: () => {}, schedule: (next) => { check = next; return () => {}; } });
  Object.assign(w.ctx().services, { heavyCommands });
  return async () => { bytes = 16 * 1024 ** 3; check(); await ticks(); };
}

/** The cloud jobs of this world, on a machine that takes none on: they stay queued. `reading`: what happens while a job's file is kept. */
function cloud(w: World, reading: () => Promise<void> = async () => {}) {
  const { h } = w;
  const kv = new KvRepo(h.db);
  const kept = new Set<string>();
  const files = { keep: async (job: string) => { kept.add(job); await reading(); }, drop: async (job: string) => { kept.delete(job); } };
  const machines = { list: () => [machineRow()], get: () => undefined };
  const jobs = new CloudJobs({ kv, clock: h.clock, wake: () => {}, changed: () => {}, clean: (value: string) => value, whole: (act: () => void) => { act(); }, log: { warn: () => {} }, files, machines, channel: {} } as never);
  Object.assign(jobs, { go: () => {} });
  const further = { refusal: () => 'none here' };
  Object.assign(h.services, { cloud: { jobs, files, machines, further } });
  const call = async () => {
    const ctx = w.ctx();
    Object.assign(ctx.services, { cloud: { jobs, files, machines, further } });
    const file = fileURLToPath(new URL('../../../package.json', import.meta.url)); // not this file: a job takes none that holds a handle of a secret
    return cloudTools.find((tool) => tool.name === 'cloud.run')!.run({ script: 'true', files: [file] } as never, ctx);
  };
  return { kv, jobs, kept, call };
}

for (const byPart of [false, true]) {
  test(`a background command ${byPart ? 'of a part' : 'of the agent'} started after the drop runs on through every later turn; a later drop ends it`, async (t) => {
    const w = world(t);
    const before = await w.background(byPart);
    await w.drop();
    assert.equal(before.ended(), true, 'what ran when the drop came ended with it');
    const after = await w.background(byPart);
    await w.turnOnIt();
    await w.turnOnIt();
    assert.equal(after.ended(), false, 'the same drop does not end what started after it');
    w.reopen();
    await ticks();
    assert.equal(after.ended(), false);
    await w.drop();
    assert.equal(after.ended(), true, 'a new drop does');
    assert.equal(w.h.wakeRows().filter((row) => /background command/.test(row.note ?? '')).length, 0, 'and wakes nobody');
  });
}

test('a pause still ends all that runs on its task, also what started under it', async (t) => {
  const w = world(t);
  const before = await w.background();
  w.h.tasks.pause(w.task.id, 'human');
  await ticks();
  assert.equal(before.ended(), true);
  const late = await w.background(); // a call of the stopped turn that was on its way
  await w.turnOnIt();
  assert.equal(late.ended(), true, 'the person\'s Stop holds');
});

test('a held command: one started after the drop runs on, one from before it ends', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world(t);
  const hold = async () => {
    const one = await w.run({ command: 'rg -n needle src' });
    t.mock.timers.tick(SOFT_SECONDS.search * 1000);
    assert.match(((await one.pending).content[0] as { text: string }).text, /^Timeout reached/);
    return one.child;
  };
  const before = await hold();
  await w.drop();
  assert.equal(before.ended(), true);
  const after = await hold();
  await w.turnOnIt();
  assert.equal(after.ended(), false);
  w.reopen();
  await w.drop();
  assert.equal(after.ended(), true);
});

const pause = async (w: World) => { w.h.tasks.pause(w.task.id, 'human'); await ticks(); };
const MEANWHILE: ReadonlyArray<readonly [string, 'dropped' | 'stopped', (w: World) => Promise<void>]> = [
  ['dropped', 'dropped', (w) => w.drop()],
  ['stopped', 'stopped', pause],
  // undone before the start is over: the task looks as it did when the command or the job began
  ['dropped and opened again', 'dropped', async (w) => { await w.drop(); w.reopen(); await ticks(); }],
  ['stopped and resumed', 'stopped', async (w) => { await pause(w); w.h.tasks.resume(w.task.id, 'human'); await ticks(); }],
];
for (const [how, word, end] of MEANWHILE) {
  test(`a command in its first wait when its task is ${how} ends when that wait is over and is not kept`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = world(t);
    const one = await w.run({ command: 'rg -n needle src' });
    await end(w);
    assert.equal(one.child.ended(), false, 'one that is over sooner gives its result as ever');
    t.mock.timers.tick(SOFT_SECONDS.search * 1000);
    const out = await one.pending;
    assert.match(said(out), new RegExp(`^Stopped: its task was ${word} while it ran`));
    assert.doesNotMatch(said(out), /run_/, 'no id: it can neither be waited for nor go to the background');
    assert.equal(one.child.ended(), true);
  });

  test(`a command that waits for memory when its task is ${how} never starts`, async (t) => {
    const w = world(t);
    const free = memory(w);
    const one = await w.run({ command: 'npm test' });
    await end(w);
    await free();
    assert.equal(w.children.length, 0);
    const out = await one.pending;
    assert.equal(out.isError, true);
    assert.match(said(out), new RegExp(`^Stopped before the command started: its task was ${word}\\.`));
  });

  test(`a command that still waits for memory at the end of its first wait when its task is ${how} says that it never started`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = world(t);
    const free = memory(w);
    const one = await w.run({ command: 'npm test' });
    await end(w);
    t.mock.timers.tick(SOFT_SECONDS.build * 1000);
    const out = await one.pending;
    assert.equal(out.isError, true);
    assert.match(said(out), new RegExp(`^Stopped before the command started: its task was ${word}\\.`));
    await free();
    assert.equal(w.children.length, 0);
    assert.equal(one.tied(), 0);
  });

  test(`a command whose secret is still read when its task is ${how} never starts, and nothing of it stays tied to the turn`, async (t) => {
    const w = world(t);
    let read = () => {};
    const secrets = { list: () => [{ id: 'sec_one', name: 'Key' }], use: () => new Promise<string>((resolve) => { read = () => resolve('a-long-value'); }), redact: (text: string) => text };
    Object.assign(w.ctx().services, { secrets });
    const one = await w.run({ command: 'rg -n needle src', env: { KEY: KEY_HANDLE } });
    assert.equal(one.tied(), 1);
    await end(w);
    read();
    assert.match(said(await one.pending), new RegExp(`^Stopped before the command started: its task was ${word}\\.`));
    assert.equal(w.children.length, 0);
    assert.equal(one.tied(), 0);
  });

  test(`a cloud job whose task is ${how} while its files are read is not given to the machine`, async (t) => {
    const w = world(t);
    const { jobs, kept, call } = cloud(w, () => end(w));
    const out = await call();
    assert.equal(out.isError, true);
    assert.match(said(out), new RegExp(`^The task of this job was ${word} while its files were read\\. Nothing was sent\\.$`));
    assert.deepEqual([jobs.list().length, kept.size], [0, 0], 'no job, and no copy of its file is left');
  });
}

test('the person\'s Stop of a turn on a dropped task ends what started after the drop too; any other end of the turn does not', async (t) => {
  const w = world(t);
  const { jobs, call } = cloud(w);
  await w.drop();
  const after = await w.background();
  assert.notEqual((await call()).isError, true);
  const turnEnds = async (outcome: 'done' | 'stopped') => { w.h.ownership.afterTurn({ agentId: 'ag_one', taskId: w.task.id, runId: 'run_1', outcome, progressed: true }); await ticks(); };
  await turnEnds('done');
  assert.deepEqual([after.ended(), jobs.list()[0].state], [false, 'queued']);
  await turnEnds('stopped');
  assert.deepEqual([after.ended(), jobs.list()[0].state], [true, 'stopped']);
  assert.equal(w.h.tasks.get(w.task.id)!.status, 'dropped');
  assert.equal(w.h.wakeRows().filter((row) => /background command/.test(row.note ?? '')).length, 0, 'and wakes nobody');
});

test('the person\'s Stop of a turn on a task that is done by now ends what its agent started since the drop', async (t) => {
  const w = world(t);
  const { jobs, call } = cloud(w);
  await w.drop();
  const after = await w.background();
  assert.notEqual((await call()).isError, true);
  w.reopen();
  w.h.tasks.finish(w.task.id, { status: 'done', summary: 'Built' }, 'ag_one');
  await ticks();
  assert.deepEqual([after.ended(), jobs.list()[0].state], [false, 'queued'], 'done alone ends nothing');
  w.h.ownership.afterTurn({ agentId: 'ag_one', taskId: w.task.id, runId: 'run_1', outcome: 'stopped', progressed: true });
  await ticks();
  assert.deepEqual([after.ended(), jobs.list()[0].state], [true, 'stopped']);
  assert.equal(w.h.tasks.get(w.task.id)!.status, 'done');
});

/** A secret store that answers only when told to: with the value, or with an error. */
function slowSecret(w: World) {
  let [read, fail] = [() => {}, () => {}];
  const use = () => new Promise<string>((resolve, reject) => { read = () => resolve('a-long-value'); fail = () => reject(new Error('locked')); });
  Object.assign(w.ctx().services, { secrets: { list: () => [{ id: 'sec_one', name: 'Key' }], use, redact: (text: string) => text } });
  return { read: () => read(), fail: () => fail() };
}
const HEAVY = { command: 'npm test', env: { KEY: KEY_HANDLE } };

for (const [how, word, end] of MEANWHILE) {
  test(`a heavy command that has its memory at once but still reads its secret when its task is ${how} says that it never started`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = world(t);
    await memory(w)();
    const secret = slowSecret(w);
    const one = await w.run(HEAVY);
    await end(w);
    t.mock.timers.tick(SOFT_SECONDS.build * 1000);
    const out = await one.pending;
    assert.equal(out.isError, true);
    assert.match(said(out), new RegExp(`^Stopped before the command started: its task was ${word}\\.`));
    secret.read();
    await ticks();
    assert.equal(w.children.length, 0);
    assert.equal(one.tied(), 0);
  });
}

test('a command given under a pause that got its memory and still reads its secret at the end of its first wait is not spawned after it said so', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world(t);
  const free = memory(w);
  const secret = slowSecret(w);
  await pause(w);
  const one = await w.run(HEAVY);
  await free();
  t.mock.timers.tick(SOFT_SECONDS.build * 1000);
  assert.match(said(await one.pending), /^Stopped before the command started: its task was stopped\./);
  secret.read();
  await ticks();
  assert.equal(w.children.length, 0, 'its secret came, and it stays unspawned');
  assert.equal(one.tied(), 0);
});

for (const command of ['npm test', 'rg -n needle src']) {
  test(`a secret that cannot be read leaves nothing of the command tied to the turn: ${command}`, async (t) => {
    const w = world(t);
    await memory(w)();
    const secret = slowSecret(w);
    const one = await w.run({ ...HEAVY, command });
    assert.equal(one.tied(), 1);
    const ended = one.pending.then((out) => out.isError, () => true);
    secret.fail();
    assert.equal(await ended, true);
    assert.equal(w.children.length, 0);
    assert.equal(one.tied(), 0);
  });
}

test('a memory line that fails leaves nothing of the command tied to the turn', async (t) => {
  const w = world(t);
  Object.assign(w.ctx().services, { heavyCommands: { enter: () => { throw new Error('no line'); } } });
  const one = await w.run({ command: 'npm test' });
  await assert.rejects(one.pending, /no line/);
  assert.equal(one.tied(), 0);
});

test('a command given while its task is stopped already still starts after its wait for memory and gives its result', async (t) => {
  const w = world(t);
  const free = memory(w);
  await pause(w);
  const one = await w.run({ command: 'npm test' });
  await free();
  assert.equal(w.children.length, 1);
  w.children[0].end();
  assert.match(said(await one.pending), /^exit /);
});

test('the person\'s Stop of a turn on a dropped task ends what is only starting too: a part\'s command in its first wait, a job whose files are read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world(t);
  await w.drop();
  const stop = async () => { w.h.ownership.afterTurn({ agentId: 'ag_one', taskId: w.task.id, runId: 'run_1', outcome: 'stopped', progressed: true }); await ticks(); };
  const { jobs, kept, call } = cloud(w, stop);
  const one = await w.run({ command: 'rg -n needle src' }, true);
  assert.match(said(await call()), /^The task of this job was stopped while its files were read\. Nothing was sent\.$/);
  assert.deepEqual([jobs.list().length, kept.size], [0, 0]);
  t.mock.timers.tick(SOFT_SECONDS.search * 1000);
  assert.match(said(await one.pending), /^Stopped: its task was stopped while it ran/);
  assert.equal(one.child.ended(), true);
});

test('what starts after its task was dropped and opened again, or stopped and resumed, goes on', async (t) => {
  const w = world(t);
  const { jobs, call } = cloud(w, () => w.turnOnIt());
  for (const [, , end] of MEANWHILE.slice(2)) {
    await end(w);
    assert.notEqual((await call()).isError, true);
  }
  await w.drop();
  assert.notEqual((await call()).isError, true, 'also under the drop, though a turn tells it again while the files are read');
  assert.deepEqual(jobs.list().map((job) => job.state).sort(), ['queued', 'stopped', 'stopped']);
});

test('a cloud job: one given after the drop goes on, one from before it is stopped', async (t) => {
  const w = world(t);
  const { h, task } = w;
  const { kv, jobs } = cloud(w);
  const give = (id: string) => { kv.set('cloud.jobs', id, jobRow(id, { agentId: 'ag_one', ...workTask(w.ctx()), taskId: task.id }), h.clock.now()); };
  give('cj_before');
  await w.drop();
  assert.equal(jobs.get('cj_before')!.state, 'stopped');
  give('cj_after');
  await w.turnOnIt();
  assert.equal(jobs.get('cj_after')!.state, 'queued');
  w.reopen();
  await w.drop();
  assert.equal(jobs.get('cj_after')!.state, 'stopped');
});
