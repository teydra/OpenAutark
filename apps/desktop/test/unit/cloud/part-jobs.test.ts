// The end of a cloud job goes to the part that started it (splits/commands.ts), as the end of its background commands does,
// and never wakes the agent's main turn for it: a part at work reads it at its next step, one whose turn is over waits for it
// and goes on, one that ended for good leaves a quiet line. A job lives on while Autark is off, so its end reaches the part
// once after a restart too, whichever of the two comes back first.
// Owns: these checks over the real cloud tools, the real jobs and the real split service (splits/fixture.ts). Never: a real
// machine – fake.ts stands in for it, and its time stands still while a job runs, until a test lets the job end.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopCloud } from '../../../src/runtime/compose/cloud.ts';
import type { CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { CHAT, part, splitAndEnd } from '../splits/fixture.ts';
import { app, ENDED, hears, inputOf, jobWakes, rowsOf, statusOf, times, waits, waitsOf, wakes } from './part-world.ts';

test('a part at work reads the end of its cloud job at its next step, once; the main turn is not woken', async (t) => {
  const a = app(t);
  splitAndEnd(a.w, [part('A'), part('B')]);
  const [one] = a.w.lanes.started;
  const offered = hears(a);
  const { id, text } = await a.start(one);
  assert.match(text, /When it ends I read how it ended and the end of its output at my next step/);
  assert.match(text, /plain text "Not finished yet: waiting for the result\."/);
  assert.doesNotMatch(text, /I am woken|shell\.exec/);
  await a.end();
  assert.deepEqual(wakes(a), [], 'nobody else hears of it');
  assert.equal(offered.length, 1);
  assert.equal(offered[0].runId, a.w.lanes.lanes.get(one)!.runId, 'its own lane');
  assert.match(offered[0].read(), new RegExp(`^My cloud job "Tests" \\(${id}\\) failed: ended with exit code 3`));
  assert.match(offered[0].read(), /two tests failed/);
  offered[0].take();
  assert.equal(offered[0].read(), '', 'once');
  assert.equal(a.jobs().get(id)!.told, true);
  a.w.lanes.end(one, 'done', { answer: 'Two tests failed; I fixed them.' });
  assert.equal(statusOf(a, one), 'done', 'nothing is open: it ended');
  assert.doesNotMatch(a.w.splits.pendingResults('ag_ava', CHAT)!.text, /cloud job/);
});

test('a part whose turn is over waits for its cloud job, however long, and goes on when it ends', async (t) => {
  const a = app(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  await a.start(one);
  waits(a, one);
  assert.equal(waitsOf(a, one), 'Waiting for the cloud job "Tests"', 'the person reads what it waits for');
  assert.equal(a.w.splits.get(one)!.split.attempts, 0, 'no attempt used');
  assert.match(a.w.splits.results('ag_ava', {}), /waiting for a background command it started, or a cloud job/);
  a.w.clock.advance(9 * 60 * 60_000);
  a.w.splits.pump();
  assert.deepEqual([statusOf(a, one), a.w.lanes.started.length], ['queued', 1], 'hours change nothing');
  await a.end();
  assert.equal(statusOf(a, one), 'running');
  assert.equal(times(inputOf(a)), 1);
  assert.match(inputOf(a), /I had ended my turn to wait for this; I go on from here/);
  assert.deepEqual(wakes(a), []);
  a.w.lanes.end(one, 'done', { answer: 'Two tests fail.' });
  assert.equal(statusOf(a, one), 'done', 'read is read');
  assert.equal(wakes(a).length, 1, 'the group came back');
  assert.deepEqual(rowsOf(a), []);
});

test('a part that ended for good wakes nobody: how its job stands is one line under its result, its end a quiet one later', async (t) => {
  const a = app(t);
  splitAndEnd(a.w, [part('A'), part('B')]);
  const [one] = a.w.lanes.started;
  const { id } = await a.start(one, { taskId: 'task_one' });
  assert.equal(a.jobs().openFor('ag_ava', 'task_one'), true, 'the part will go on with it');
  a.w.lanes.end(one, 'done', { answer: 'Finished: the tests run in the cloud.' });
  assert.equal(statusOf(a, one), 'done');
  assert.equal(a.jobs().openFor('ag_ava', 'task_one'), false, 'its end brings nobody back');
  const first = a.w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(first.text, new RegExp(`Its cloud job "Tests" \\(${id}\\) still runs\\.`));
  a.w.splits.markGathered('run_next', first.splitIds);
  await a.end();
  assert.deepEqual(wakes(a), [], 'quiet');
  const late = a.w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(late.text, /^A cloud job that a part of me had left running ended after I read that part's result:\n- #1 "A" \(group sgr_\w+\): My cloud job "Tests" \(cj_\w+\) failed: ended with exit code 3/);
  assert.match(late.text, /two tests failed/);
  a.w.splits.markGathered('run_after', late.splitIds);
  assert.equal(a.w.splits.pendingResults('ag_ava', CHAT), undefined, 'once');
});

test('a stopped part\'s cloud job ends with it and wakes nobody, also after a restart and when the app stopped in between', async (t) => {
  for (const when of ['at once', 'parts first', 'jobs first', 'cut'] as const) {
    const a = app(t);
    splitAndEnd(a.w, [part('A'), part('B')]);
    const [one] = a.w.lanes.started;
    const { id } = await a.start(one);
    waits(a, one);
    if (when === 'parts first' || when === 'jobs first') a.restart(when);
    // The app stopped after the part was marked as stopped and before its job was: the next start ends the job.
    if (when === 'cut') a.restart('parts first', () => { a.w.db.run('UPDATE splits SET status = \'stopped\' WHERE id = ?', [one]); });
    else a.w.splits.stop({ splitId: one }, 'Not needed.');
    await a.until('stopped', id);
    assert.equal(statusOf(a, one), 'stopped', when);
    assert.deepEqual(jobWakes(a), [], when);
    assert.deepEqual(rowsOf(a), [], when);
    stopCloud(a.w.services);
  }
});

test('after a restart the job runs on, and its real end reaches the waiting part once, whichever comes back first', async (t) => {
  for (const order of ['parts first', 'jobs first'] as const) {
    const a = app(t);
    splitAndEnd(a.w, [part('A')]);
    const [one] = a.w.lanes.started;
    const { id } = await a.start(one);
    waits(a, one);
    a.restart(order);
    assert.deepEqual([statusOf(a, one), a.w.lanes.started.length], ['queued', 0], `${order}: it still waits`);
    assert.equal(waitsOf(a, one), 'Waiting for the cloud job "Tests"');
    await a.end();
    assert.equal(a.machine.ran.get(id), 1, 'it ran once');
    assert.deepEqual(a.w.lanes.started, [one], order);
    assert.equal(times(inputOf(a)), 1);
    assert.doesNotMatch(inputOf(a), /unknown/);
    a.w.lanes.end(one, 'done', { answer: 'Two tests fail.' });
    a.restart(order);
    assert.deepEqual([statusOf(a, one), a.w.lanes.started.length], ['done', 0], 'and not again after the next start');
    assert.deepEqual(jobWakes(a), []);
  }
});

test('the app stopped between the part\'s row and the job\'s mark: the end is there once, in both orders', async (t) => {
  for (const order of ['parts first', 'jobs first'] as const) for (const cut of ['handed over, not marked', 'ended, not handed over', 'marked, not handed over', 'the job is gone'] as const) {
    const a = app(t);
    splitAndEnd(a.w, [part('A')]);
    const [one] = a.w.lanes.started;
    const { id } = await a.start(one);
    waits(a, one);
    a.w.lanes.usable = false; // its next attempt has not started when the app stops
    const [{ key, value: running }] = a.kv.list<Record<string, unknown>>('split.command');
    await a.end();
    assert.equal(a.jobs().get(id)!.told, true);
    a.restart(order, () => {
      const { told: _told, ...job } = a.kv.get<CloudJob>('cloud.jobs', id)!;
      if (cut === 'handed over, not marked' || cut === 'ended, not handed over') a.kv.set('cloud.jobs', id, job, 0);
      if (cut !== 'handed over, not marked') a.kv.set('split.command', key, running, 0);
      if (cut === 'the job is gone') a.kv.delete('cloud.jobs', id);
    });
    const label = `${order}, ${cut}`;
    assert.deepEqual(a.w.lanes.started, [one], label);
    if (cut === 'the job is gone') assert.match(inputOf(a), /My cloud job "Tests" \(cj_\w+\) is no longer known here; its outcome is unknown/, label);
    else assert.equal(times(inputOf(a)), 1, label);
    assert.deepEqual(wakes(a), [], label);
    a.w.lanes.end(one, 'done', { answer: 'Two tests fail.' });
    assert.equal(statusOf(a, one), 'done', label);
    assert.deepEqual(rowsOf(a), [], label);
    stopCloud(a.w.services);
  }
});

test('a job that ends while Autark closes is told after the next start, once', async (t) => {
  const a = app(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const { id } = await a.start(one);
  waits(a, one);
  const jobs = a.jobs();
  stopCloud(a.w.services);
  jobs.drop('cm_one');
  assert.deepEqual([rowsOf(a)[0].note, a.kv.get<CloudJob>('cloud.jobs', id)!.state], [undefined, 'running'], 'nothing is told that is not kept');
  a.restart('parts first');
  await a.end();
  assert.equal(times(inputOf(a)), 1);
});

test('a job whose part is unknown, or was never handed to it, wakes the agent as before', async (t) => {
  const a = app(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  const { text } = await a.start('spl_gone');
  assert.match(text, /I am woken when it ends/);
  await a.end();
  assert.equal(wakes(a).length, 1);
  assert.match(wakes(a)[0], ENDED);

  const b = app(t);
  splitAndEnd(b.w, [part('A')]);
  await b.start(b.w.lanes.started[0]);
  for (const row of b.kv.list('split.command')) b.kv.delete('split.command', row.key); // the app stopped between the two rows
  await b.end();
  assert.equal(wakes(b).length, 1, 'lost to nobody');
  assert.equal(statusOf(a, one), 'running');
});

test('a job of a main turn wakes the agent as before, also after a restart', async (t) => {
  for (const order of [undefined, 'parts first', 'jobs first'] as const) {
    const a = app(t);
    const { id, text } = await a.start();
    assert.match(text, /^Job cj_\w+ "Tests" goes to the cloud machine\. I am woken when it ends \(at most \d+ min of its own\); cloud\.job shows it before that\.$/);
    assert.equal('splitId' in a.jobs().get(id)!, false);
    assert.deepEqual(rowsOf(a), []);
    if (order) a.restart(order);
    await a.end();
    assert.equal(wakes(a).length, 1, String(order));
    assert.match(wakes(a)[0], ENDED);
    if (order) { a.restart(order); assert.equal(wakes(a).length, 1, 'once'); }
  }
});

test('who stops a job decides who hears of it: its own part nothing, a waiting part why, the main turn never', async (t) => {
  const own = app(t);
  splitAndEnd(own.w, [part('A')]);
  const [mine] = own.w.lanes.started;
  const job = await own.start(mine);
  assert.match(await own.stop(job.id, mine), /is told to stop\. Nobody is woken for it\.$/);
  await own.until('stopped', job.id);
  own.w.lanes.end(mine, 'done', { answer: 'Stopped it; not needed.' });
  assert.equal(statusOf(own, mine), 'done', 'it waits for nothing');

  for (const [by, why] of [['origin', 'my origin stopped it'], ['task', 'its task was stopped']] as const) {
    const a = app(t);
    splitAndEnd(a.w, [part('A')]);
    const [one] = a.w.lanes.started;
    const { id } = await a.start(one, { taskId: 'task_one' });
    waits(a, one);
    if (by === 'origin') assert.match(await a.stop(id), /The part of me that started it reads that\.$/);
    else a.jobs().stopOf('task_one', why);
    await a.until('stopped', id);
    assert.equal(statusOf(a, one), 'running', 'it goes on instead of waiting for ever');
    assert.match(inputOf(a), new RegExp(`My cloud job "Tests" \\(${id}\\) was told to stop: ${why}\\.`));
    assert.deepEqual(wakes(a), []);
  }
});

test('a job that waits for its turn is stopped at once, and its waiting part goes on', async (t) => {
  const a = app(t);
  splitAndEnd(a.w, [part('A')]);
  const [one] = a.w.lanes.started;
  await a.start(undefined, { name: 'Build' });
  const { id, text } = await a.start(one, { name: 'Tests\nof the login page', behind: true });
  assert.match(text, /goes to the cloud machine, after the job before it\./);
  waits(a, one);
  assert.equal(waitsOf(a, one), 'Waiting for the cloud job "Tests of the login page"');
  assert.match(await a.stop(id), /is stopped; it had not started\. The part of me that started it reads that\.$/);
  assert.match(inputOf(a), /\nMy cloud job "Tests of the login page" \(cj_\w+\) was stopped: my origin stopped it\.\n/);
  assert.deepEqual(wakes(a), []);
});
