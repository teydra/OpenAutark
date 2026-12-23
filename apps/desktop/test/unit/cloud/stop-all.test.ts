// 2.1.204 (23.12.2026): the person's "Stop all" (agents/work-stop.ts) ends every cloud job as it ends every command: one that runs,
// one that waits for its turn, one without a task, and one that is still being prepared. Who started it reads that once.
// Owns: these checks with the real latch, jobs and wake queue (part-world.ts). Never: that a wake waits for the Resume – that is
// files/shell-stop-all.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { part, splitAndEnd } from '../splits/fixture.ts';
import { app, jobWakes, rowsOf, statusOf, textOf, tick, type App } from './part-world.ts';

const modes = (a: App) => a.machine.sent.flatMap((message) => message.modes);
const told = (name: string, id: string) => `My cloud job "${name}" (${id}) was stopped: the person had stopped all agent work.`;
/** The queue joins the notes of one chat into one wake: each note by itself. */
const notes = (a: App) => jobWakes(a).flatMap((wake) => wake.split('\n\n')).sort();

function stage(t: TestContext) {
  const a = app(t);
  Object.assign(a.w.lanes, { setHalted() {}, haltAll: () => ({ runIds: [] }) });
  const stop = new WorkStop({ services: () => a.w.services });
  bindWorkStop(a.w.services, stop);
  return { a, stop };
}

test('"Stop all" ends the job that runs and the one behind it; each tells its agent once, also after a restart', async (t) => {
  const { a, stop } = stage(t);
  const runs = await a.start();
  const waits = await a.start(undefined, { name: 'Build', behind: true });
  stop.stop();
  assert.equal(a.jobs().get(waits.id)!.state, 'stopped', 'at once');
  await a.until('stopped', runs.id);
  const both = [told('Tests', runs.id), told('Build', waits.id)].sort();
  assert.deepEqual([a.machine.ran.has(waits.id), modes(a).includes('cancel'), notes(a)], [false, true, both]);
  a.restart('jobs first');
  await a.end();
  assert.deepEqual(notes(a), both);
});

test('a job that was stopped before says nothing more, and a part is stopped with its job', async (t) => {
  const { a, stop } = stage(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const own = await a.start(one);
  const before = await a.start(undefined, { name: 'Build', taskId: 'task_one', behind: true });
  await a.stop(before.id);
  stop.stop();
  await a.until('stopped', own.id);
  assert.equal(statusOf(a, one), 'stopped');
  assert.deepEqual([jobWakes(a), rowsOf(a)], [[], []]);
});

test('a job that is still being prepared at that moment is not given; after the Resume the next one runs', async (t) => {
  const { a, stop } = stage(t);
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx());
  stop.stop();
  assert.equal(textOf(await given as never), 'The person stopped all agent work while its files were read. Nothing was sent.');
  await tick();
  assert.deepEqual([a.jobs().list(), modes(a)], [[], []]);
  stop.resume();
  const { id } = await a.start();
  assert.equal(a.jobs().get(id)!.state, 'running');
});
