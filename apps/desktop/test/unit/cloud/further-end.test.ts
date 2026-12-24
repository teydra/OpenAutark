// How the start of a further machine ends (cloud/further.ts): why it was called off or failed stands at the job it was asked for
// with, and how long the last ones took is measured, not guessed.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { jobNote, jobReport } from '../../../src/shared/text/cloud-text.ts';
import { T0 } from './fake.ts';
import { HOUR, MIN, world } from './line-world.ts';

type World = ReturnType<typeof world>;
const report = (w: World, id: string) => jobReport(w.jobs.get(id)!);
const note = (w: World, id: string) => jobNote(w.jobs.get(id)!);

test('the job ends before the turn of its machine comes: its note says so, and after the call-off its report says why', async () => {
  const w = world([], { plan: () => ({ ms: MIN }) });
  w.machines.start(); await w.clock.run(1_000); w.starts[0].ready(); await w.clock.run(1_000);
  w.add('cj_a');
  assert.deepEqual([w.ask('cj_b'), w.ask('cj_c')], ['Cloud machine 2', 'Cloud machine 3']);
  await w.clock.run(10 * MIN); // the window of the second stays open so long, the first takes every job
  assert.deepEqual(w.states(), { cj_a: 'done', cj_b: 'done', cj_c: 'done' });
  assert.match(note(w, 'cj_c'), /\nCloud machine 3, which I asked for with it, is not ready yet; if no job waits when its turn comes, its start is called off\.\n/);
  w.starts[1].ready(); await w.clock.run(10_000);
  assert.deepEqual([w.starts.length, w.ids().length], [2, 2], 'no window opened for the third');
  assert.match(report(w, 'cj_c'), /\nThe start of Cloud machine 3 was called off: no job waited for a machine any more\.(\n|$)/);
  assert.doesNotMatch(report(w, 'cj_b') + note(w, 'cj_b'), /Cloud machine 2/, 'that one came');
});

test('called off while its job still waits: an earlier start is enough, the person removed it, or stopped all work', async () => {
  const covered = world(); covered.add('cj_a');
  covered.ask('cj_b'); covered.ask('cj_c'); await covered.clock.run(MIN);
  covered.jobs.stop('cj_b'); // one job waits, and the second machine is still on its way when the third has its turn
  covered.starts[0].ready(); await covered.clock.run(1_000);
  assert.deepEqual([covered.starts.length, covered.states().cj_c], [1, 'queued']);
  assert.match(report(covered, 'cj_c'), /The start of Cloud machine 3 was called off: those starting before it are enough for the jobs that wait\./);

  const taken = world(); taken.add('cj_a');
  taken.ask('cj_b'); taken.ask('cj_c'); await taken.clock.run(MIN);
  taken.remove(taken.ids()[2]); await taken.clock.run(1_000);
  assert.match(report(taken, 'cj_c'), /The start of Cloud machine 3 was called off: it was removed in Settings › Devices\./);
  assert.doesNotMatch(report(taken, 'cj_b'), /called off/);

  const stopped = world(); stopped.add('cj_a'); stopped.ask('cj_b'); stopped.ask('cj_c'); await stopped.clock.run(MIN);
  stopped.on.stopped = true; stopped.jobs.stopAll('the person stopped all agent work');
  stopped.starts[0].ready(); await stopped.clock.run(MIN);
  assert.match(report(stopped, 'cj_c'), /The start of Cloud machine 3 was called off: the person stopped all agent work\./);
});

test('a start that fails after the answer leaves its reason at the job, also when Autark ended meanwhile; it is told until the end', async () => {
  const w = world(); w.add('cj_a'); w.ask('cj_b'); await w.clock.run(2 * MIN);
  assert.doesNotMatch(report(w, 'cj_b'), /The start of/);
  w.starts[0].fail(new CloudError('limit', 'x', { freeAt: T0 + 5 * HOUR })); await w.clock.run(1_000);
  assert.match(report(w, 'cj_b'), new RegExp(`\\nThe start of Cloud machine 2 failed: Plan limit reached.*${T0 + 5 * HOUR}\\.$`));
  await w.clock.run(2 * HOUR);
  assert.equal(w.states().cj_b, 'done');
  assert.match(note(w, 'cj_b'), /\nThe start of Cloud machine 2 failed: Plan limit reached/);

  const again = world(); again.add('cj_a'); again.ask('cj_b'); await again.clock.run(2 * MIN);
  again.restart(); await again.clock.run(1_000);
  assert.match(report(again, 'cj_b'), /\nThe start of Cloud machine 2 failed: /);
  assert.deepEqual(again.further.startSeconds(), []);
});

test('how long a start takes comes from the last three that became ready here, from the call on, and outlives a restart', async () => {
  const w = world([], { plan: () => ({ ms: 10 * HOUR }) });
  w.machines.start(); await w.clock.run(1_000); w.starts[0].ready(); await w.clock.run(1_000);
  assert.deepEqual(w.further.startSeconds(), [], "the person's own first start is not one an agent asked for");
  w.add('cj_a');
  const seconds = [40, 100, 60, 150];
  for (const [i, took] of seconds.entries()) {
    w.ask(`cj_${i}`); await w.clock.run(took * 1_000);
    w.starts[i + 1].ready(); await w.clock.run(10_000);
  }
  const took = w.further.startSeconds();
  assert.equal(took.length, 3);
  for (const [i, one] of took.entries()) assert.ok(one >= seconds[i + 1] && one <= seconds[i + 1] + 10, String(took)); // until its first signed line was seen
  w.ask('cj_x'); await w.clock.run(MIN);
  w.starts[5].fail(new CloudError('other', '', { why: 'window_closed' })); await w.clock.run(1_000);
  w.restart();
  assert.deepEqual(w.further.startSeconds(), took, 'a failed start is no measure');
});
