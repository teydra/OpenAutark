// 6.1.18: a Claude plan the person switched off in Settings gets no new cloud job, whatever its machines are doing; what runs there
// is looked after as before, and whoever waits hears once why. With its texts.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import { jobHeldNote, jobText, machineText } from '../../../src/shared/text/cloud-text.ts';
import { jobRow, offline } from './fake.ts';
import { HOUR, MIN, row, world } from './line-world.ts';

const OFF = 'This Claude plan is switched off in Settings › Models';
type World = ReturnType<typeof world>;
/** What the person reads of each machine. */
const seen = (w: World) => w.jobs.line.views(w.jobs.open()).map((view) => machineText(view, String));
/** How often a job's script was sent, arrived or not. */
const scripts = (w: World) => w.at('cm_one').sent.filter(({ modes }) => modes.includes('run')).length;
/** One machine with a job of 220 minutes, and one behind it. */
const long = async (rows?: Parameters<typeof world>[0], ...behind: string[]) => {
  const w = world(rows, { plan: () => ({ ms: 220 * MIN }) });
  for (const id of ['cj_a', ...behind]) w.jobs.add(jobRow(id, { minutes: 230, at: w.clock.at }));
  await w.clock.run(MIN);
  return w;
};

/** Two machines, each on a plan of its own. */
const PLANS = () => [row('cm_one'), row('cm_two', { account: 'acc_two' })];

test('one machine, its plan switched off: no job goes there and who waits hears it once, also over a restart; switched on again they run', async () => {
  const w = world();
  w.turn('acc_one', 'off');
  w.add('cj_a', 'cj_b');
  await w.clock.run(9 * MIN);
  assert.deepEqual([w.at('cm_one').sent.length, w.held, w.jobs.openFor('ag_one', 'task_one')], [0, [], true]);
  await w.clock.run(HOUR);
  assert.deepEqual([[...w.held].sort(), w.jobs.openFor('ag_one', 'task_one')], [['cj_a', 'cj_b'], false], 'told, and the task no longer counts on it');
  w.restart();
  await w.clock.run(HOUR);
  assert.deepEqual([w.at('cm_one').sent.length, w.held.length, w.states()], [0, 2, { cj_a: 'queued', cj_b: 'queued' }]);
  w.turn('acc_one', 'on');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.wakes], [['cm_one'], ['cm_one'], ['cj_a', 'cj_b']]);
  w.turn('acc_one', 'off');
  w.add('cj_c');
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_c'), w.held.length], [[], 3], 'the next time it is told again');
});

test('two machines on two plans, one switched off: the other takes every job and nobody is told to wait', async () => {
  const w = world(PLANS());
  w.turn('acc_one', 'off');
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(1_000);
  assert.deepEqual(w.counts(), { free: 0, busy: 1, starting: 0, waiting: 2 });
  await w.clock.run(3 * HOUR);
  assert.deepEqual([w.ran('cj_a'), w.ran('cj_b'), w.ran('cj_c'), w.at('cm_one').sent.length, w.held], [['cm_two'], ['cm_two'], ['cm_two'], 0, []]);
  w.add('cj_d', 'cj_e');
  await w.clock.run(1_000);
  w.turn('acc_one', 'on'); // cm_two stands idle for long: with no job at this moment it would be let go
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_d'), w.ran('cj_e')], [['cm_two'], ['cm_one']], 'switched on, it takes the one that waits');
});

test('a job that runs there goes on to its end and can be stopped; the next one waits', async () => {
  const w = world();
  w.add('cj_a', 'cj_b', 'cj_c');
  await w.clock.run(5 * MIN);
  w.turn('acc_one', 'off');
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.wakes, w.ran('cj_b')], [{ cj_a: 'done', cj_b: 'queued', cj_c: 'queued' }, ['cj_a'], []]);
  assert.deepEqual([...w.held].sort(), ['cj_b', 'cj_c'], 'the one that ran was never said to stand still');
  w.turn('acc_one', 'on');
  await w.clock.run(5 * MIN);
  assert.equal(w.states().cj_b, 'running');
  w.turn('acc_one', 'off');
  w.jobs.stop('cj_b');
  await w.clock.run(5 * MIN);
  assert.deepEqual([w.states().cj_b, w.at('cm_one').sent.at(-1)!.modes, w.ran('cj_c')], ['stopped', ['cancel'], []]);
});

test('switched off beside a job that runs for hours: the one behind it is told after ten minutes, once, and the running one never', async () => {
  for (const restarts of [false, true]) {
    const w = await long(undefined, 'cj_b');
    w.turn('acc_one', 'off');
    await w.clock.run(5 * MIN);
    if (restarts) w.restart();
    await w.clock.run(4 * MIN);
    assert.deepEqual([w.held, w.jobs.openFor('ag_one', 'task_one')], [[], true]);
    await w.clock.run(2 * MIN);
    assert.deepEqual([w.held, w.states()], [['cj_b'], { cj_a: 'running', cj_b: 'queued' }]);
    w.add('cj_c');
    await w.clock.run(2 * HOUR);
    assert.deepEqual([w.held, w.states().cj_a], [['cj_b', 'cj_c'], 'running'], 'a later one hears it too');
    await w.clock.run(2 * HOUR);
    assert.deepEqual([w.held, w.states().cj_a, w.wakes], [['cj_b', 'cj_c'], 'done', ['cj_a']], 'and nobody hears it again');
  }
});

test('the ten minutes begin with each switch-off, and a job another machine can take is not told', async () => {
  const w = await long(undefined, 'cj_b');
  w.turn('acc_one', 'off'); await w.clock.run(8 * MIN);
  w.turn('acc_one', 'on'); await w.clock.run(MIN);
  w.turn('acc_one', 'off'); await w.clock.run(8 * MIN);
  assert.deepEqual(w.held, []);
  await w.clock.run(3 * MIN);
  assert.deepEqual(w.held, ['cj_b']);
  const two = await long(PLANS(), 'cj_b', 'cj_c');
  two.turn('acc_one', 'off'); await two.clock.run(2 * HOUR);
  assert.deepEqual([two.held, two.states()], [[], { cj_a: 'running', cj_b: 'running', cj_c: 'queued' }]);
});

test('a machine whose plan is switched off is not at work while its jobs only wait', async () => {
  const w = world();
  w.turn('acc_one', 'off');
  w.add('cj_a');
  await w.clock.run(MIN);
  const [view] = w.jobs.line.views(w.jobs.open());
  assert.deepEqual([view.state, view.jobs.length, seen(w)], ['ready', 1, [OFF]]);
  const runs = await long(undefined, 'cj_b');
  runs.turn('acc_one', 'off');
  assert.equal(runs.jobs.line.views(runs.jobs.open())[0].state, 'working');
});

test('no further machine on the first one\'s plan while that is switched off: the agent reads whose plan it is', async () => {
  const w = world(PLANS());
  w.turn('acc_one', 'off');
  w.add('cj_a');
  await w.clock.run(1_000);
  assert.deepEqual(w.states(), { cj_a: 'running' }, 'the other plan still takes jobs');
  assert.equal(w.ask('cj_b'), `${OFF}; further cloud machines start only on the plan of cm_one.`);
});

test('switched off while a job\'s files are read: the other machine takes it, and with none nothing of it goes out', async () => {
  for (const rows of [PLANS(), [row('cm_one')]]) {
    const w = world(rows); const read = w.reads();
    w.jobs.add(jobRow('cj_f', { files: [{ name: 'a.txt' }], at: w.clock.at }));
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    for (let i = 0; i < 6; i += 1) { for (const one of read.splice(0)) one.done(); await w.clock.run(100); }
    await w.clock.run(HOUR);
    assert.deepEqual([w.at('cm_one').sent.length, w.ran('cj_f'), w.held], rows.length > 1 ? [0, ['cm_two'], []] : [0, [], ['cj_f']]);
  }
});

test('switched off between two messages of one job: the second waits, and the job runs once when the plan is on again', async () => {
  const w = world(); const read = w.reads();
  w.jobs.add(jobRow('cj_f', { files: [{ name: 'big.bin' }], at: w.clock.at }));
  await w.clock.run(100);
  read[0].done(Buffer.alloc(6_000_000, 7));
  await w.clock.run(100);
  assert.deepEqual([w.states().cj_f, w.at('cm_one').sent.length], ['sent', 1]);
  w.turn('acc_one', 'off');
  await w.clock.run(HOUR);
  assert.deepEqual([w.at('cm_one').sent.length, w.ran('cj_f'), w.held], [1, [], ['cj_f']]);
  assert.deepEqual([jobText(w.jobs.get('cj_f')!), seen(w)], ['is being handed over, no answer yet', [OFF]], 'only a file went out: nobody reads that its script did');
  w.turn('acc_one', 'on');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.states().cj_f, w.ran('cj_f'), w.wakes], ['done', ['cm_one'], ['cj_f']]);
});

test('switched off right after the script went out: the job is found there and kept awake, also over a restart and when its send seemed to fail', async () => {
  for (const how of ['stays', 'restarts', 'no word of the send']) {
    const w = world(); const machine = w.at('cm_one');
    if (how === 'no word of the send') { const send = machine.send.bind(machine); machine.send = async (...args) => { await send(...args); machine.send = send; throw offline(); }; }
    w.add('cj_a');
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    assert.deepEqual([w.states(), machine.sent.length], [{ cj_a: 'sent' }, 1], how);
    if (how === 'restarts') w.restart();
    await w.clock.run(4 * MIN);
    assert.equal(w.states().cj_a, 'running', how);
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes, w.held], [{ cj_a: 'done' }, ['cm_one'], ['cj_a'], []], how);
  }
});

test('switched off before the script arrived: it is looked for, nothing goes out, no lost internet ends it, and switched on it runs once', async () => {
  for (const restarts of [false, true]) {
    const w = world(); const machine = w.at('cm_one');
    const send = machine.send.bind(machine); const look = machine.look.bind(machine);
    machine.send = async () => { throw offline(); };
    w.add('cj_a');
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    machine.send = send;
    if (restarts) w.restart();
    await w.clock.run(5 * MIN);
    machine.look = async () => { throw offline(); };
    await w.clock.run(HOUR);
    machine.look = look;
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), machine.sent.length, w.held], [{ cj_a: 'sent' }, 0, ['cj_a']]);
    w.turn('acc_one', 'on');
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'done' }, ['cm_one'], ['cj_a']]);
  }
});

test('the script goes out hours after the first file and the plan is switched off again at once: its time counts from the script', async () => {
  const w = world(); const read = w.reads(); const machine = w.at('cm_one');
  w.jobs.add(jobRow('cj_f', { files: [{ name: 'big.bin' }], at: w.clock.at }));
  await w.clock.run(100);
  read[0].done(Buffer.alloc(6_000_000, 7));
  await w.clock.run(100);
  w.turn('acc_one', 'off');
  await w.clock.run(3 * HOUR);
  const send = machine.send.bind(machine);
  machine.send = async (to, text) => { await send(to, text); if (machine.sent.at(-1)!.modes.includes('run')) { machine.send = send; w.turn('acc_one', 'off'); } };
  w.turn('acc_one', 'on');
  await w.clock.run(2 * HOUR);
  assert.deepEqual([w.states(), w.ran('cj_f'), scripts(w), w.wakes], [{ cj_f: 'done' }, ['cm_one'], 1, ['cj_f']]);
});

test('switched on again it looks before it sends: a script that arrived is not sent twice, and a job lost meanwhile is told', async () => {
  for (const [ms, end] of [[3 * MIN, { state: 'done', why: undefined }], [HOUR, { state: 'failed', why: 'asleep' }]] as const) {
    const w = world(); const machine = w.at('cm_one'); const look = machine.look.bind(machine);
    w.add('cj_a');
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    machine.look = async () => { throw offline(); };
    await w.clock.run(ms);
    machine.look = look;
    w.turn('acc_one', 'on');
    await w.clock.run(HOUR);
    const { state, why } = w.jobs.get('cj_a')!;
    assert.deepEqual([{ state, why }, w.ran('cj_a'), scripts(w), w.wakes], [end, ['cm_one'], 1, ['cj_a']]);
  }
});

test('a job that was only sent can be stopped while the plan is off, and what may run there is called off', async () => {
  const w = world();
  w.add('cj_a');
  await w.clock.run(100);
  w.turn('acc_one', 'off');
  w.jobs.stop('cj_a');
  await w.clock.run(5 * MIN);
  assert.deepEqual([w.states(), w.at('cm_one').sent.at(-1)!.modes], [{ cj_a: 'stopped' }, ['cancel']]);
});

test('a job that needs an earlier one\'s files waits for that machine, though another is free', async () => {
  const w = world(PLANS());
  w.add('cj_a');
  await w.clock.run(HOUR);
  assert.deepEqual(w.ran('cj_a'), ['cm_one']);
  w.turn('acc_one', 'off');
  w.jobs.add(jobRow('cj_next', { machine: 'cm_one', after: 'cj_a', session: 'session_fake', at: w.clock.at }));
  await w.clock.run(HOUR);
  assert.deepEqual([w.ran('cj_next'), w.held], [[], ['cj_next']]);
  w.turn('acc_one', 'on');
  await w.clock.run(HOUR);
  assert.deepEqual(w.ran('cj_next'), ['cm_one']);
});

test('what a reader sees: the plan is switched off, beside a job that still runs, and never in place of a worse state', () => {
  type View = Parameters<typeof machineText>[0];
  const off = OFF;
  const text = (state: View['state'], jobs: View['jobs'] = []) => machineText({ state, since: 1, off: 1, jobs }, String);
  const job = (state: 'queued' | 'sent' | 'running') => ({ id: 'cj_a', name: 'Tests', state, at: 1, agentId: 'ag_one', ...(state !== 'queued' ? { sentAt: 5 } : {}) });
  assert.deepEqual([text('ready'), text('asleep'), text('limit'), text('working', [job('queued')]), text('working', [job('sent')])], [off, off, off, off, off]);
  assert.equal(text('working', [job('queued'), job('running')]), `Working on "Tests" since 5. ${off}`);
  assert.equal(text('starting'), `Starting. ${off}`);
  assert.equal(text('signed_out'), 'Claude Code is signed out on this PC');
  assert.match(text('failed'), /^Not reachable/);
  const note = (state: 'ready' | 'signed_out') => jobHeldNote({ id: 'cj_a', name: 'Tests' }, { state });
  assert.match(note('ready'), /^My cloud job "Tests" \(cj_a\) stands still: the Claude plan of its machine is switched off in Settings › Models.*its end still comes by itself after that\.$/);
  assert.match(note('signed_out'), /signed out on this PC.*after the sign-in\.$/);
});
