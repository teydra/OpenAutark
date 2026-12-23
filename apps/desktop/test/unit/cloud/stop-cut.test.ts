// What the second review of 23.12.2026 found in stops that a crash or a silent machine cuts: a stop is not lost over a restart,
// "stopped" is said only when it is known, and what somebody has to hear is told once.
// Owns: these checks (part-world.ts). Never: a stop that goes through – that is part-jobs-stop.test.ts and stop-all.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { HELD_MS } from '../../../src/runtime/cloud/jobs.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { jobText } from '../../../src/shared/text/cloud-text.ts';
import { CHAT, part, splitAndEnd } from '../splits/fixture.ts';
import { app, ENDED, inputOf, jobWakes, rowsOf, statusOf, tick, times, waits, type App } from './part-world.ts';

const WHY = 'the person had stopped all agent work';
const offline = () => new CloudError('offline', 'no internet');
const signedOut = () => new CloudError('signed_out', 'signed out');
const modes = (a: App) => a.machine.sent.flatMap((message) => message.modes);
const ticks = async (count = 20) => { for (let i = 0; i < count; i++) await tick(); };
function one(t: TestContext) {
  const a = app(t);
  splitAndEnd(a.w, [part('A')]);
  return { a, id: a.w.lanes.started[0] };
}
/** The job of a part whose script is on its way – the machine has not said a word – and whose stop has not gone out. */
async function cutStop(t: TestContext) {
  const { a, id } = one(t);
  a.machine.deaf = 1; a.clock.held = () => a.machine.sent.length > 0;
  await cloudTools[0].run({ script: 'echo test' }, a.ctx(id)); await tick();
  const [job] = a.jobs().list(); const late = a.machine.sent[0].text;
  a.w.splits.stop({ splitId: id }, 'ag_ava');
  assert.deepEqual([a.jobs().get(job.id)!.state, a.jobs().get(job.id)!.stopping, modes(a)], ['sent', true, ['run']]);
  return { a, job, late };
}

test('a stop that had not gone out when Autark ended goes out after the start, however often the first looks fail', async (t) => {
  const { a, job, late } = await cutStop(t);
  const look = a.machine.look.bind(a.machine); let failures = 6;
  a.machine.look = async () => { if (failures-- > 0) throw offline(); return look(); };
  a.restart('jobs first'); await a.end();
  assert.deepEqual([a.jobs().get(job.id)!.state, modes(a)], ['stopped', ['run', 'cancel']]);
  await a.machine.send(a.w.services.cloud!.machines.list()[0], late);
  assert.equal(a.machine.ran.has(job.id), false, 'the late script finds its place taken');
});

test('a stop the machine never confirms is not called stopped', async (t) => {
  const { a, job } = await cutStop(t);
  a.machine.look = async () => { throw offline(); };
  a.machine.send = async () => { throw offline(); };
  a.restart('jobs first'); await a.end();
  const end = a.jobs().get(job.id)!;
  assert.deepEqual([end.state, end.why, jobWakes(a)], ['failed', 'not_stopped', []]);
  assert.match(jobText(end), /did not confirm it: it may run on there/);
});

test('Autark ended before a job stood in its part\'s list: stopping the part after the start stops the job', async (t) => {
  for (const order of ['jobs first', 'parts first'] as const) {
    const { a, id } = one(t);
    await a.start(); const behind = await a.start(id, { behind: true });
    a.restart(order, () => { for (const row of a.kv.list('split.command')) a.kv.delete('split.command', row.key); });
    assert.equal(a.w.splits.stop({ splitId: id }, 'ag_ava'), 1);
    await a.end();
    assert.deepEqual([a.jobs().get(behind.id)!.state, a.machine.ran.has(behind.id), rowsOf(a)], ['stopped', false, []], order);
  }
});

test('Autark ended before a job stood in its part\'s list: its end reaches the part that still lives, once', async (t) => {
  const { a, id } = one(t);
  await a.start(id);
  a.restart('jobs first', () => { for (const row of a.kv.list('split.command')) a.kv.delete('split.command', row.key); });
  waits(a, id);
  await a.end();
  assert.deepEqual([statusOf(a, id), times(inputOf(a)), jobWakes(a)], ['running', 1, []]);
});

test('the word of a "Stop all" that could not be stored is told after the next start, once', async (t) => {
  const a = app(t);
  const { id } = await a.start();
  const wake = a.w.wakes.wake.bind(a.w.wakes);
  a.w.wakes.wake = () => { throw new Error('disk full'); };
  a.jobs().stopAll(WHY);
  a.w.wakes.wake = wake;
  assert.deepEqual(jobWakes(a), []);
  for (let i = 0; i < 2; i++) {
    a.restart('jobs first'); await a.end();
    assert.deepEqual(jobWakes(a), [`My cloud job "Tests" (${id}) was told to stop: ${WHY}.`]);
  }
});

test('an end whose output has empty lines is told once, also when Autark ended before it was marked as told', async (t) => {
  const a = app(t);
  a.machine.plan = () => ({ ms: 5 * 60_000, output: 'first paragraph\n\nsecond paragraph' });
  const { id } = await a.start(); await a.end();
  const before = jobWakes(a); const job = a.jobs().get(id)!;
  assert.match(before[0], /first paragraph\n\nsecond paragraph/);
  a.restart('jobs first', () => a.kv.set('cloud.jobs', id, { ...job, told: false }, a.clock.now()));
  assert.deepEqual(jobWakes(a), before);
});

test('a second sign-out in the same turn of a part is told as well, though the words are the same', async (t) => {
  const { a, id } = one(t);
  a.machine.plan = () => ({ ms: 45 * 60_000, exit: 3 });
  a.clock.held = () => modes(a).includes('wait'); // a turn there keeps the machine awake; from then on only a poke moves the loop
  await cloudTools[0].run({ script: 'npm test', name: 'Tests', minutes: 60 }, a.ctx(id)); await ticks(60);
  assert.deepEqual([a.jobs().list()[0].state, modes(a)], ['running', ['run', 'wait']]);
  waits(a, id);
  const signOut = async () => {
    a.machine.faults.push(signedOut()); a.jobs().poke('cm_one'); await ticks();
    assert.equal(a.w.services.cloud!.machines.list()[0].state, 'signed_out');
    a.clock.at += HELD_MS; a.jobs().poke('cm_one'); await ticks();
  };
  await signOut();
  const turns = a.w.lanes.turns.length;
  assert.match(inputOf(a), /stands still/);
  await a.w.services.cloud!.machines.check('cm_one'); await ticks();
  await signOut();
  a.w.lanes.end(id, 'done', { answer: 'Signed in again, so the tests run.' });
  assert.deepEqual([statusOf(a, id), a.w.lanes.turns.length], ['running', turns + 1], 'its turn began before the second one');
  assert.match(inputOf(a), /stands still/);
  await a.w.services.cloud!.machines.check('cm_one'); await a.end();
  a.w.lanes.end(id, 'done', { answer: 'All but the tests.' });
  assert.equal(times(`${inputOf(a)}\n${a.w.splits.pendingResults('ag_ava', CHAT)?.text ?? ''}`), 1);
  assert.equal(ENDED.test(jobWakes(a).join('\n')), false);
});
