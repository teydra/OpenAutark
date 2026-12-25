// What the review of 23.12.2026 found in the ends of a part's cloud jobs: a stop that comes while a job is on its way to the
// machine, a plan that is signed out for days, an agent that is archived, and a crash between a result and the job's end.
// Owns: these checks (part-world.ts). Never: the usual ways of an end – those are part-jobs.test.ts.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { CloudFiles } from '../../../src/runtime/cloud/files.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { HELD_MS } from '../../../src/runtime/cloud/jobs.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { stopCloud } from '../../../src/runtime/compose/cloud.ts';
import { CHAT, part, splitAndEnd } from '../splits/fixture.ts';
import { jobRow } from './fake.ts';
import { app, ENDED, hears, inputOf, jobWakes, rowsOf, statusOf, textOf, tick, times, waits, waitsOf, type App } from './part-world.ts';

const DAY = 24 * 60 * 60_000;
const signedOut = () => new CloudError('signed_out', 'signed out');
const modes = (a: App) => a.machine.sent.flatMap((message) => message.modes);
const ticks = async (count = 20) => { for (let i = 0; i < count; i++) await tick(); };
function one(t: TestContext, data?: string) {
  const a = app(t, data);
  splitAndEnd(a.w, [part('A')]);
  return { a, id: a.w.lanes.started[0] };
}
/** Its job outlasts the ten minutes till somebody is told: once the plan is back, it still runs there. */
const lasts = (a: App) => { a.machine.plan = () => ({ ms: 25 * 60_000, exit: 3, output: 'two tests failed\n' }); };
const folder = async (t: TestContext) => { const dir = await mkdtemp(path.join(os.tmpdir(), 'autark-cloud-')); t.after(() => rm(dir, { recursive: true, force: true })); return dir; };

test('a part stopped while cloud.run still prepares its job: the script never goes out', async (t) => {
  const { a, id } = one(t);
  const run = cloudTools[0].run({ script: 'echo test' }, a.ctx(id));
  a.w.splits.stop({ splitId: id }, 'Not needed.');
  await run; await a.end();
  assert.deepEqual([a.jobs().list()[0].state, a.machine.ran.size, modes(a), jobWakes(a)], ['stopped', 0, [], []]);
});

test('a part stopped while cloud.run reads the files from this PC: its turn is over, so the job is not given', async (t) => {
  const { a, id } = one(t, await folder(t));
  const file = path.join(await folder(t), 'a.txt');
  await writeFile(file, 'content');
  const turn = new AbortController(); // ends with its turn, as the lane of a stopped part does
  const files = a.w.services.cloud!.files; const keep = files.keep.bind(files); let kept = '';
  files.keep = async (job, name, bytes) => { await keep(job, name, bytes); kept = job; a.w.splits.stop({ splitId: id }, 'Not needed.'); turn.abort(); };
  const out = await cloudTools[0].run({ script: 'cat a.txt', files: [file] }, a.ctx(id, undefined, turn.signal));
  await a.end();
  assert.equal(textOf(out as never), 'The turn that gives this job ended while its files were read. Nothing was sent.');
  assert.deepEqual([a.jobs().list(), rowsOf(a), modes(a)], [[], [], []]);
  await assert.rejects(files.kept(kept, 'a.txt'), 'the copy of the file is gone too');
});

test('a part stopped while the files of its job are read: nothing goes out, and the next job on the machine runs', async (t) => {
  const { a, id } = one(t);
  let go = () => {};
  a.w.services.cloud!.files.kept = () => new Promise((resolve) => { go = () => resolve(Buffer.from('content')); });
  const job = 'cj_12345678';
  a.jobs().add(jobRow(job, { splitId: id, agentId: 'ag_ava', files: [{ name: 'a.txt' }] }));
  a.w.splits.commandStarted!(id, { id: job, command: 'test', cloud: true });
  a.w.splits.stop({ splitId: id }, 'Not needed.');
  const next = await a.start(undefined, { behind: true });
  go(); await a.end();
  assert.deepEqual([a.jobs().get(job)!.state, a.machine.ran.has(job), a.machine.ran.get(next.id)], ['stopped', false, 1]);
});

test('after a restart the waiting job of a part stopped meanwhile is not sent', async (t) => {
  const { a, id } = one(t);
  const first = await a.start(); const behind = await a.start(id, { behind: true });
  waits(a, id);
  a.restart('parts first', () => { a.kv.delete('cloud.jobs', first.id); a.w.db.run("UPDATE splits SET status='stopped' WHERE id=?", [id]); });
  await a.end();
  assert.deepEqual([a.jobs().get(behind.id)!.state, a.machine.ran.has(behind.id), rowsOf(a).length], ['stopped', false, 0]);
});

test('a job stopped while the plan is signed out is called off after the sign-in, not sent', async (t) => {
  const { a, id } = one(t);
  a.machine.faults.push(signedOut());
  a.clock.held = () => true;
  await cloudTools[0].run({ script: 'echo test' }, a.ctx(id)); await ticks();
  const [job] = a.jobs().list();
  assert.deepEqual([job.state, a.w.services.cloud!.machines.list()[0].state], ['sent', 'signed_out']);
  waits(a, id);
  a.w.splits.stop({ splitId: id }, 'Not needed.');
  await a.w.services.cloud!.machines.check('cm_one'); await a.end();
  assert.deepEqual([a.jobs().get(job.id)!.state, a.machine.ran.size, modes(a)], ['stopped', 0, ['run', 'cancel']]);
});

test('a script that got lost on its way is not sent again once its job is stopped; a late one would find its place taken', async (t) => {
  const { a, id } = one(t);
  a.machine.deaf = 1; a.clock.held = () => a.machine.sent.length > 0;
  await cloudTools[0].run({ script: 'echo test' }, a.ctx(id)); await ticks();
  const [job] = a.jobs().list(); const [lost] = a.machine.sent;
  assert.deepEqual([job.state, modes(a)], ['sent', ['run']]);
  a.w.splits.stop({ splitId: id }, 'Not needed.');
  await a.end();
  assert.deepEqual([a.jobs().get(job.id)!.state, modes(a)], ['stopped', ['run', 'cancel']]);
  await a.machine.send(a.w.services.cloud!.machines.list()[0], lost.text);
  assert.equal(a.machine.ran.size, 0);
});

test('signed out for longer: a waiting part hears so once and goes on without the job; the real end comes later, once, and wakes nobody', async (t) => {
  const { a, id } = one(t);
  const job = await a.start(id, { taskId: 'task_one' });
  waits(a, id);
  assert.equal(a.jobs().openFor('ag_ava', 'task_one'), true);
  a.machine.faults.push(signedOut());
  a.clock.go(); await ticks();
  assert.equal(a.w.services.cloud!.machines.list()[0].state, 'signed_out');
  assert.equal(statusOf(a, id), 'running');
  assert.match(inputOf(a), /My cloud job "Tests" \(cj_\w+\) had no end in sight at \d+ \w+ \d\d:\d\d: Claude Code was signed out on this PC/);
  assert.equal(a.jobs().openFor('ag_ava', 'task_one'), false, 'nothing here wakes the task: it is reminded again');
  for (let day = 0; day < 7; day++) { a.clock.at += DAY; a.jobs().poke('cm_one'); await ticks(3); }
  assert.deepEqual([a.jobs().get(job.id)!.state, jobWakes(a)], ['running', []]);
  a.w.lanes.end(id, 'done', { answer: 'All but the tests: the plan is signed out.' });
  assert.equal(statusOf(a, id), 'done', 'it does not wait for that job again');
  await a.w.services.cloud!.machines.check('cm_one'); await a.end();
  assert.equal(times(a.w.splits.pendingResults('ag_ava', CHAT)!.text), 1);
  assert.deepEqual(jobWakes(a), []);
});

test('a part that ended while its job stood still: its origin reads when that was, which stays true once the plan is back', async (t) => {
  const { a, id } = one(t); lasts(a);
  await a.start(id);
  waits(a, id);
  a.machine.faults.push(signedOut());
  a.clock.go(); await ticks();
  a.w.lanes.end(id, 'done', { answer: 'All but the tests.' });
  assert.equal(statusOf(a, id), 'done');
  a.clock.held = () => true; // the plan is back, and the job goes on there
  a.w.services.cloud!.machines.accountChanged({ id: 'acc_one', state: 'ok' }); await ticks();
  const read = a.w.splits.pendingResults('ag_ava', CHAT)!.text;
  assert.match(read, /Its cloud job "Tests" \(cj_\w+\) stood still at .*\d\d:\d\d, as only the person could bring its machine back \(Settings › Models\); its end still comes by itself\./);
  assert.doesNotMatch(read, /no end in sight/);
});

test('signed out for longer: a part at work reads it at its next step, and an end that comes right after is not lost with it', async (t) => {
  const { a, id } = one(t);
  const offered = hears(a);
  a.w.lanes.splitLanes = () => [{ splitId: id, runId: 'run_part' }] as never;
  await a.start(id);
  a.machine.faults.push(signedOut());
  a.clock.go(); await ticks();
  assert.equal(offered.length, 1);
  assert.match(offered[0].read(), /stands still/);
  await a.w.services.cloud!.machines.check('cm_one'); await a.end();
  offered[0].take();
  assert.equal(offered.length, 2);
  assert.match(offered[1].read(), ENDED);
  offered[1].take();
  assert.deepEqual([offered[1].read(), rowsOf(a).length], ['', 1], 'told once; read for good only when this attempt comes to its end');
  a.w.lanes.end(id, 'done', { answer: 'The tests failed; it stands in my report.' });
  assert.deepEqual([statusOf(a, id), rowsOf(a).length, jobWakes(a)], ['done', 0, []]);
});

test('a part that has not read yet that its job stands still waits for it again once the plan is back, and reads only its end', async (t) => {
  const { a, id } = one(t); lasts(a);
  await a.start(id);
  a.machine.faults.push(signedOut());
  a.clock.go(); await ticks(); // told while the part works
  assert.match(JSON.stringify(rowsOf(a)), /had no end in sight/);
  a.clock.held = () => true; // the plan is back, and the job goes on there
  a.w.services.cloud!.machines.accountChanged({ id: 'acc_one', state: 'ok' }); await ticks();
  waits(a, id); // it is not told now what no longer holds, and it waits as for any other job
  await a.end();
  assert.equal(statusOf(a, id), 'running');
  assert.doesNotMatch(inputOf(a), /no end in sight/);
  assert.equal(times(inputOf(a)), 1);
});

test('an agent whose wake about a job that stands still was not read yet: it goes once the plan is back', async (t) => {
  const { a } = one(t); lasts(a);
  await a.start();
  a.clock.held = () => true;
  a.machine.faults.push(signedOut()); a.jobs().poke('cm_one'); await ticks();
  a.clock.at += HELD_MS; for (let i = 0; i < 2; i++) { a.jobs().poke('cm_one'); await ticks(); }
  assert.equal(jobWakes(a).filter((note) => note.includes('had no end in sight')).length, 1);
  a.w.services.cloud!.machines.accountChanged({ id: 'acc_one', state: 'ok' }); await ticks();
  assert.deepEqual(jobWakes(a), []);
  await a.end();
  assert.deepEqual(jobWakes(a).map((note) => ENDED.test(note)), [true]);
});

test('signed out for longer: the job of a main turn wakes it once for that and once for the end; a short sign-out says nothing', async (t) => {
  const { a } = one(t);
  await a.start();
  a.clock.held = () => true;
  a.machine.faults.push(signedOut()); a.jobs().poke('cm_one'); await ticks();
  assert.equal(a.w.services.cloud!.machines.list()[0].state, 'signed_out');
  a.clock.at += HELD_MS - 1; a.jobs().poke('cm_one'); await ticks();
  assert.deepEqual(jobWakes(a), []);
  a.clock.at += 1; for (let i = 0; i < 3; i++) { a.jobs().poke('cm_one'); await ticks(); }
  assert.equal(jobWakes(a).filter((note) => note.includes('stands still')).length, 1);
  await a.w.services.cloud!.machines.check('cm_one'); await a.end();
  assert.equal(jobWakes(a).filter((note) => ENDED.test(note)).length, 1);
});

test('an archived agent leaves no job behind: neither of a part whose result waits nor of one whose result was read', async (t) => {
  for (const read of [false, true]) {
    const { a, id } = one(t);
    const job = await a.start(id);
    a.w.lanes.end(id, 'done', { answer: 'Finished; the job still runs.' });
    if (read) a.w.db.run("UPDATE split_groups SET status='gathered'");
    a.w.bus.emit('agent.upserted', { id: 'ag_ava', name: 'Ava', archivedAt: a.clock.now() } as never);
    await a.end();
    assert.deepEqual([a.jobs().get(job.id)!.state, rowsOf(a).length, jobWakes(a)], ['stopped', 0, []]);
  }
});

test('the app ended between a result and the job\'s end: the file that lies there is the result', async (t) => {
  const { a, id } = one(t, await folder(t));
  a.machine.plan = () => ({ ms: 5 * 60_000, files: { 'report.txt': Buffer.from('yes') } });
  const job = /^Job (cj_\w+)/.exec(textOf(await cloudTools[0].run({ script: 'echo yes > report.txt', results: ['report.txt'] }, a.ctx(id)) as never))![1];
  await a.until('running', job);
  waits(a, id);
  const { files } = a.w.services.cloud!; const save = files.save.bind(files); let saved = '';
  files.save = async (...args) => { saved = await save(...args); stopCloud(a.w.services); return saved; };
  await a.end();
  assert.equal(a.jobs().get(job)!.state, 'running');
  a.restart('parts first'); await a.end();
  assert.deepEqual([a.jobs().get(job)!.results[0].path, await readFile(saved, 'utf8')], [saved, 'yes']);
  assert.ok(inputOf(a).includes(saved));
});

test('only the very same file counts as a result that was saved before: another content or a link stays a refusal', async (t) => {
  const dir = await folder(t); const files = new CloudFiles({ data: path.join(dir, 'data'), workspace: dir });
  const file = await files.save('cj_12345678', 'a.txt', Buffer.from('one'));
  assert.equal(await files.save('cj_12345678', 'a.txt', Buffer.from('one')), file);
  await assert.rejects(files.save('cj_12345678', 'a.txt', Buffer.from('two')), /EEXIST/);
  const other = path.join(dir, 'other.txt'); await writeFile(other, 'one'); await unlink(file);
  try { await symlink(other, file); } catch { t.diagnostic('no links for this user on this PC'); return; }
  await assert.rejects(files.save('cj_12345678', 'a.txt', Buffer.from('one')), /EEXIST/);
});

test('an end that cannot hold the whole output says so, and where the rest is', async (t) => {
  const { a, id } = one(t);
  a.machine.plan = () => ({ ms: 90_000, output: `FIRST${'a'.repeat(3_100)}LAST` });
  await a.start(id);
  waits(a, id); await a.end();
  assert.match(inputOf(a), /The end of its output \(cloud\.job shows more of it\), as the machine printed it[^\n]*\n…a+LAST/);
  assert.match((cloudTools[0].inputSchema.properties as Record<string, { description: string }>).script.description, /the last of it \(at most 1,800 characters\) comes back by itself/);
});

test('a part whose job is stopped while that cannot be passed on hears of it once, with the reason, also over a restart', async (t) => {
  const { a, id } = one(t);
  const job = await a.start(id, { taskId: 'task_x' });
  waits(a, id);
  const set = KvRepo.prototype.set; let fails = true;
  t.mock.method(KvRepo.prototype, 'set', function (this: KvRepo, ...row: Parameters<typeof set>) {
    const now = row[2] as CloudJob;
    if (fails && row[0] === 'cloud.jobs' && (now.stopping || now.state === 'stopped') && !now.notice) throw new Error('database is locked');
    set.apply(this, row);
  });
  a.jobs().stop(job.id, 'the task was stopped');
  a.restart('jobs first');
  await ticks();
  assert.deepEqual([statusOf(a, id), rowsOf(a).map((row) => row.note)], ['queued', [undefined]], 'the end without its reason is not passed on');
  fails = false;
  await a.end(); await ticks(200);
  const heard = a.w.lanes.turns.flatMap((turn) => turn.notes.map((note) => note.text)).join('\n');
  assert.equal(heard.split(job.id).length - 1, 1, heard);
  assert.match(heard, /the task was stopped/);
});
