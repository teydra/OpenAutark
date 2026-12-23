// 2.1.204 (23.12.2026): the person's "Stop all" (agents/work-stop.ts) ends every cloud job as it ends every command: one that runs,
// one that waits for its turn, one without a task, and one that is still being prepared. Who started it reads that once.
// Owns: these checks with the real latch, jobs and wake queue (part-world.ts). Never: that a wake waits for the Resume – that is
// files/shell-stop-all.test.ts.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { part, splitAndEnd } from '../splits/fixture.ts';
import { app, rowsOf, statusOf, tick, type App } from './part-world.ts';

const modes = (a: App) => a.machine.sent.flatMap((message) => message.modes);
const STOPPED = /^My cloud job "(Tests|Build)" \(cj_\w+\) was stopped: the person had stopped all agent work\.$/;

function stage(t: TestContext) {
  const a = app(t);
  Object.assign(a.w.lanes, { setHalted() {}, haltAll: () => ({ runIds: [] }) });
  const stop = new WorkStop({ services: () => a.w.services });
  bindWorkStop(a.w.services, stop);
  return { a, stop };
}

test('Resume does not resurrect a job which Stop all caught before registration', async (t) => {
  const { a, stop } = stage(t);
  const given = cloudTools[0].run({ script: 'echo test' }, a.ctx());
  stop.stop();
  stop.resume();
  await given;
  await tick();
  assert.deepEqual([a.jobs().list(), modes(a)], [[], []]);
});
test('Stop all reports the cloud job left by a finished part to its origin without a restart', async (t) => {
  const { a, stop } = stage(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const job = await a.start(one);
  a.w.lanes.end(one, 'done', { answer: 'Finished: the tests run in the cloud.' });
  assert.equal(statusOf(a, one), 'done');
  stop.stop();
  await a.until('stopped', job.id);
  stop.resume();
  assert.match(rowsOf(a)[0]?.note ?? '', STOPPED);
});

