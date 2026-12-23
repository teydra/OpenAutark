// A job belongs to the session it was handed to (CloudJob.session): a machine started anew keeps its id but has an empty disk, so
// no script runs twice and none without its files, whatever the clock says. And what a machine that failed or went does to jobs.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { jobRow, offline, T0 } from './fake.ts';
import { HOUR, MIN, row, TWO, world } from './line-world.ts';

type World = ReturnType<typeof world>;
/** The session of this machine is gone, and the person starts it anew: same id, new session. */
const anew = async (w: World, id: string) => {
  w.machines.fault(w.machines.get(id)!, new CloudError('gone', 'gone')); w.machines.start(id);
  await w.clock.run(1_000);
  w.starts.at(-1)!.ready(); await w.clock.run(10_000);
};

test('a script the old session accepted is not handed to the new one after a restart, and its agent hears that it is lost', async () => {
  const w = world(TWO()); const old = w.at('cm_two'); const send = old.send.bind(old);
  old.send = async (machine, text) => { await send(machine, text); await new Promise<void>(() => {}); }; // the answer never comes back
  w.add('cj_a', 'cj_b'); await w.clock.run(1_000);
  assert.deepEqual([w.ran('cj_b'), w.states().cj_b, w.jobs.get('cj_b')!.session], [['cm_two'], 'sent', 'session_fake']);
  await anew(w, 'cm_two');
  w.restart(); await w.clock.run(MIN);
  assert.deepEqual([w.ran('cj_b'), w.at('cm_two').sent.length], [['cm_two'], 0], 'the new session was asked nothing');
  assert.deepEqual([w.states().cj_b, w.jobs.get('cj_b')!.why, w.wakes], ['failed', 'lost', ['cj_b']]);
});

test('a row from before the field: handed over before its machine was started anew, it is lost; otherwise it goes on', async () => {
  for (const [startedAt, state] of [[T0 + MIN, 'failed'], [T0 - MIN, 'done']] as const) {
    const w = world([row('cm_one', { startedAt })]);
    w.kv.set('cloud.jobs', 'cj_old', jobRow('cj_old', { state: 'sent', sentAt: T0 }), T0);
    w.restart(); await w.clock.run(HOUR);
    assert.deepEqual([w.states().cj_old, w.ran('cj_old').length], [state, state === 'done' ? 1 : 0]);
  }
});

test('a job that builds on another never runs in a new session, also after the clock was set back; a clock set ahead does not end it', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b'); await w.clock.run(MIN);
  w.jobs.add(jobRow('cj_next', { machine: 'cm_two', after: 'cj_b', session: 'session_fake', at: w.clock.at }));
  w.clock.at -= HOUR;
  await anew(w, 'cm_two'); await w.clock.run(2 * HOUR);
  assert.deepEqual([w.ran('cj_next'), w.jobs.get('cj_next')!.why], [[], 'lost']);

  const same = world([row('cm_one'), row('cm_two', { startedAt: T0 + HOUR })]);
  same.jobs.add(jobRow('cj_next', { machine: 'cm_two', after: 'cj_gone', session: 'session_fake' })); await same.clock.run(HOUR);
  assert.deepEqual([same.ran('cj_next'), same.states().cj_next], [['cm_two'], 'done']);
});

test('only a machine whose start failed is left: its jobs end at once with its reason, and that reason stays', async () => {
  const w = world();
  w.add('cj_a'); w.ask('cj_b'); w.add('cj_c'); await w.clock.run(100);
  const { id } = w.starts[0];
  w.starts[0].fail(new CloudError('other', 'refused by policy', { why: 'no_session' })); await w.clock.run(100);
  w.remove('cm_one'); await w.clock.run(MIN);
  const { state, why, detail } = w.machines.get(id)!;
  assert.deepEqual([w.at(id).sent.length, state, why, detail], [0, 'failed', 'no_session', 'refused by policy']);
  for (const one of ['cj_b', 'cj_c']) {
    const job = w.jobs.get(one)!;
    assert.deepEqual([job.state, job.why, job.sentAt], ['failed', 'not_sent', undefined]);
    assert.match(job.detail!, /made no cloud session.*refused by policy/);
  }
  assert.deepEqual([...w.wakes].sort(), ['cj_a', 'cj_b', 'cj_c']);
});

test('a machine that is only out of reach is tried before one whose start failed', async () => {
  const w = world([row('cm_one', { state: 'failed', why: 'no_session', session: undefined }), row('cm_two', { state: 'failed', why: 'offline' })]);
  w.add('cj_a'); await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_a'), w.states().cj_a, w.at('cm_one').sent.length], [['cm_two'], 'done', 0]);
  const out = world([row('cm_one', { state: 'failed', why: 'offline' })]);
  out.at('cm_one').faults.push(offline());
  out.add('cj_a'); await out.clock.run(HOUR);
  assert.equal(out.states().cj_a, 'done', 'and one failed call does not end its job');
});

test('a machine whose session is gone is handed nothing, though its id still stands there, and one out of reach is tried before it', async () => {
  const gone = row('cm_one', { state: 'failed', why: 'gone', detail: 'Session not found' });
  const w = world([gone]);
  w.add('cj_a'); await w.clock.run(MIN);
  const job = w.jobs.get('cj_a')!;
  assert.deepEqual([w.at('cm_one').sent.length, job.state, job.why, job.sentAt, job.session], [0, 'failed', 'not_sent', undefined, undefined]);
  assert.match(job.detail!, /no longer exists/);
  const two = world([gone, row('cm_two', { state: 'failed', why: 'offline' })]);
  two.add('cj_a'); await two.clock.run(HOUR);
  assert.deepEqual([two.ran('cj_a'), two.states().cj_a], [['cm_two'], 'done']);
});

test('a machine started anew while a result file is on its way: the job is done, and the file says why it did not come', async () => {
  const w = world(undefined, { plan: () => ({ ms: MIN, files: { 'a.txt': Buffer.from('a'), 'b.txt': Buffer.from('b') } }) });
  const one = w.at('cm_one'); const send = one.send.bind(one);
  one.send = async (machine, text) => {
    await send(machine, text);
    if (one.sent.at(-1)!.modes.includes('get')) { w.machines.fault(w.machines.get('cm_one')!, new CloudError('gone', 'gone')); w.machines.start('cm_one'); }
  };
  w.jobs.add(jobRow('cj_a', { results: [{ name: 'a.txt' }, { name: 'b.txt' }] })); await w.clock.run(HOUR);
  const why = 'the machine was started anew'; // during the question for the first, before the one for the second
  assert.deepEqual([w.states().cj_a, w.jobs.get('cj_a')!.results.map(({ problem }) => problem)], ['done', [why, why]]);
});

test('a look that was under way when its machine was removed brings no job back', async () => {
  const w = world(TWO());
  w.add('cj_a', 'cj_b');
  const two = w.at('cm_two'); const look = two.look.bind(two);
  two.look = async () => { const seen = await look(); if (seen.markers.some((one) => one.kind === 'running') && w.machines.get('cm_two')) w.remove('cm_two'); return seen; };
  await w.clock.run(2 * MIN);
  assert.deepEqual([w.states().cj_b, w.jobs.get('cj_b')!.why, w.wakes], ['failed', 'gone', ['cj_b']]);
  w.restart(); await w.clock.run(MIN);
  assert.deepEqual(w.wakes, ['cj_b']);
});
