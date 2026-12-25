// What the second review of 23.12.2026 found in a part's cloud jobs: words and scripts that come late. A script that arrives after
// its job was stopped, a job given while a look at an older output fails, and an old word that is offered again after the end.
// Owns: these checks (part-world.ts). Never: a stop before or between two tries – that is part-jobs-stop.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { part, splitAndEnd } from '../splits/fixture.ts';
import { jobRow } from './fake.ts';
import { app, ENDED, hears, inputOf, jobWakes, rowsOf, statusOf, tick, times, waits, type App } from './part-world.ts';

const signedOut = () => new CloudError('signed_out', 'signed out');
const modes = (a: App) => a.machine.sent.flatMap((message) => message.modes);
const ticks = async (count = 30) => { for (let i = 0; i < count; i++) await tick(); };
/** A message of before reaches the machine only now. */
const arrives = (a: App, text: string) => a.machine.send(a.w.services.cloud!.machines.list()[0], text);
function one(t: TestContext) {
  const a = app(t);
  splitAndEnd(a.w, [part('A')]);
  return { a, id: a.w.lanes.started[0] };
}

test('a job stopped while the machine is silent is called off at once, after the first try and after the second', async (t) => {
  for (const tries of [1, 2]) {
    const { a, id } = one(t);
    a.machine.deaf = tries; a.clock.held = () => a.machine.sent.length === tries;
    await cloudTools[0].run({ script: 'echo test' }, a.ctx(id)); await ticks(150);
    const [job] = a.jobs().list(); const at = a.clock.now();
    assert.deepEqual([job.state, modes(a)], ['sent', Array(tries).fill('run')]);
    a.w.splits.stop({ splitId: id }, 'Not needed.');
    await a.end();
    assert.deepEqual([a.jobs().get(job.id)!.state, modes(a)], ['stopped', [...Array(tries).fill('run'), 'cancel']]);
    assert.ok(a.machine.sent[tries].at - at < 30_000, 'the cancel does not wait for the time of an answer');
    await arrives(a, a.machine.sent[tries - 1].text);
    assert.deepEqual([a.machine.ran.size, jobWakes(a)], [0, []]);
  }
});

test('a stopped job whose files are gone after a restart is called off too: its script may still be on its way', async (t) => {
  const { a, id } = one(t);
  const job = 'cj_12345678';
  a.machine.deaf = 1; a.clock.held = () => a.machine.sent.length > 0;
  a.w.services.cloud!.files.kept = async () => Buffer.from('content');
  a.jobs().add(jobRow(job, { splitId: id, agentId: 'ag_ava', files: [{ name: 'a.txt' }] }));
  a.w.splits.commandStarted!(id, { id: job, command: 'test', cloud: true });
  await ticks();
  assert.equal(a.jobs().get(job)!.state, 'sent');
  a.w.splits.stop({ splitId: id }, 'Not needed.');
  a.machine.faults.push(signedOut());
  a.restart('parts first'); await ticks();
  await a.w.services.cloud!.machines.check('cm_one'); await a.end();
  assert.deepEqual([a.jobs().get(job)!.state, modes(a)], ['stopped', ['put', 'run', 'cancel', 'cancel']]); // the first one met the plan signed out
  await arrives(a, a.machine.sent[0].text);
  assert.equal(a.machine.ran.size, 0);
});

test('a running job stopped while the machine does not answer how it stands is called off as well', async (t) => {
  const { a, id } = one(t);
  a.machine.plan = () => ({ ms: 25 * 60_000 });
  const job = await a.start(id); await ticks();
  const look = a.machine.look.bind(a.machine); // what was said before is no longer in the transcript, and the question goes unheard
  a.machine.look = async () => { const seen = await look(); return modes(a).includes('cancel') ? seen : { ...seen, markers: [] }; };
  a.restart('jobs first'); await ticks();
  assert.equal(modes(a).at(-1), 'hold');
  a.w.splits.stop({ splitId: id }, 'Not needed.');
  await a.end();
  assert.deepEqual([a.jobs().get(job.id)!.state, modes(a).slice(-2), jobWakes(a)], ['stopped', ['hold', 'cancel'], []]);
});

test('a job without files stopped in the very moment it is given stays stopped, and nothing goes out', async (t) => {
  const { a } = one(t);
  a.jobs().add(jobRow('cj_12345678'));
  a.jobs().stop('cj_12345678');
  await a.end();
  assert.deepEqual([a.jobs().get('cj_12345678')!.state, modes(a), jobWakes(a)], ['stopped', [], []]);
});

test('a job given while a look at an older output fails runs all the same, and its part hears the end once', async (t) => {
  const { a, id } = one(t);
  const old = await a.start(); await a.end();
  a.clock.held = () => true; a.machine.deaf = 2;
  const failed = a.jobs().output(a.jobs().get(old.id)!, 0, 100).then(() => false, () => true);
  const next = await a.start(id, { behind: true });
  waits(a, id);
  await a.end();
  assert.deepEqual([await failed, a.machine.ran.get(next.id), statusOf(a, id)], [true, 1, 'running']);
  assert.equal(times(inputOf(a)), 1);
});

test('the word that a job stands still, offered again after the job ended, does not bring the end a second time', async (t) => {
  const { a, id } = one(t);
  const offered = hears(a);
  a.w.lanes.splitLanes = () => [{ splitId: id, runId: 'run_part' }] as never;
  await a.start(id);
  a.machine.faults.push(signedOut());
  a.clock.go(); await ticks();
  assert.match(offered[0].read(), /stands still/);
  await a.w.services.cloud!.machines.check('cm_one'); await a.end(); // the part has read neither of the two yet
  assert.equal(offered.length, 2);
  assert.deepEqual([offered[0].read(), ENDED.test(offered[1].read())], ['', true]);
  offered[0].take();
  assert.equal(rowsOf(a).length, 1, 'the end is still to be read');
  offered[1].take();
  assert.deepEqual([offered[1].read(), rowsOf(a).length], ['', 1], 'told once; read for good only when this attempt comes to its end');
  a.w.lanes.end(id, 'done', { answer: 'The tests failed; it stands in my report.' });
  assert.deepEqual([statusOf(a, id), rowsOf(a).length, jobWakes(a)], ['done', 0, []]);
});
