// 6.1.18: a Claude plan the person switched off in Settings gets no new cloud job, whatever its machines are doing; what runs there
// is looked after as before, and whoever waits hears once why. With its texts.
// Owns: nothing in production. Never: a real start.

import assert from 'node:assert/strict';
import test from 'node:test';
import * as texts from '../../../src/shared/text/cloud-text.ts';
import { jobRow, offline } from './fake.ts';
import { HOUR, MIN, row, world } from './line-world.ts';

const { jobHeldNote, jobText, machineText } = texts;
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

test('switched on again it looks before it sends: a script that arrived is not sent twice, and a job lost meanwhile is told', async () => {
  for (const [ms, end] of [[3 * MIN, { state: 'done', why: undefined }], [20 * MIN, { state: 'failed', why: 'asleep' }], [HOUR, { state: 'failed', why: 'asleep' }]] as const) {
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

/** No way through from now on; the answer brings the internet back. */
const cut = (w: World) => {
  const machine = w.at('cm_one'); const send = machine.send.bind(machine); const look = machine.look.bind(machine);
  machine.send = async () => { throw offline(); }; machine.look = async () => { throw offline(); };
  return () => { machine.send = send; machine.look = look; };
};
/** One job whose script the machine just took. */
const taken = async (minutes = 30) => {
  const w = world(undefined, { plan: () => ({ ms: 10 * MIN }) });
  w.jobs.add(jobRow('cj_a', { minutes, at: w.clock.at }));
  await w.clock.run(100);
  assert.deepEqual([w.states(), scripts(w)], [{ cj_a: 'sent' }, 1]);
  return w;
};

test('no internet for three minutes right after the script was taken: the job runs to its end and is told once, plan on or off, also over a restart', async () => {
  for (const plan of ['on', 'off'] as const) for (const restarts of [false, true]) {
    const w = await taken(); const back = cut(w);
    if (plan === 'off') w.turn('acc_one', 'off');
    if (restarts) w.restart();
    await w.clock.run(3 * MIN);
    back();
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), scripts(w), w.wakes], [{ cj_a: 'done' }, ['cm_one'], 1, ['cj_a']], `${plan} ${restarts}`);
  }
});

test('no internet till the time of a sent job is over: nobody says that it could not be sent, only that nobody knows whether it ran', async () => {
  for (const restarts of [false, true]) {
    const w = await taken(); cut(w);
    if (restarts) w.restart();
    await w.clock.run(30 * MIN);
    assert.deepEqual([w.states(), w.wakes], [{ cj_a: 'sent' }, []], 'till then it is asked for');
    await w.clock.run(10 * MIN);
    assert.deepEqual([w.jobs.get('cj_a')!.why, w.states(), w.wakes, w.ran('cj_a')], ['unknown', { cj_a: 'failed' }, ['cj_a'], ['cm_one']]);
    assert.match(texts.jobNote(w.jobs.get('cj_a')!), /failed: there was no way through to the machine after it was sent, so nobody knows whether it ran there/);
  }
});

test('switched on, stopped or "Stop all" while the machine is being looked at: none of them is lost', async () => {
  for (const what of ['on', 'stop', 'stop all'] as const) {
    const w = world(undefined, { plan: () => ({ ms: 5 * MIN }) }); const machine = w.at('cm_one'); const look = machine.look.bind(machine);
    machine.deaf = 1; // the script never arrives
    w.jobs.add(jobRow('cj_a', { minutes: 10, at: w.clock.at }));
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    const since = w.clock.at;
    machine.look = async () => {
      const found = await look();
      if (w.clock.at - since >= 12 * MIN) { // the last look before the long pause: the job's time is over
        machine.look = look;
        if (what === 'on') w.turn('acc_one', 'on'); else if (what === 'stop') w.jobs.stop('cj_a'); else w.jobs.stopAll('Stop all');
      }
      return found;
    };
    await w.clock.run(2 * HOUR);
    const end = what === 'on' ? [{ cj_a: 'done' }, ['cm_one'], ['run', 'run', 'wait'], ['cj_a'], []]
      : [{ cj_a: 'stopped' }, [], ['run', 'cancel'], [], what === 'stop' ? [] : ['cj_a Stop all']];
    assert.deepEqual([w.states(), w.ran('cj_a'), machine.sent.flatMap(({ modes }) => modes), w.wakes, w.told], end, what);
  }
});

test('switched on during a look: only a look that began after that decides whether the script goes out again', async () => {
  const w = world(undefined, { plan: () => ({ ms: 5 * MIN }) }); const machine = w.at('cm_one');
  const send = machine.send.bind(machine); const look = machine.look.bind(machine);
  let late: (() => Promise<void>) | undefined;
  machine.send = async (to, text) => { machine.send = send; late = () => send(to, text); }; // taken, and on its way for a while
  w.add('cj_a');
  await w.clock.run(100);
  w.turn('acc_one', 'off');
  machine.look = async () => { const found = await look(); machine.look = look; await late!(); w.turn('acc_one', 'on'); return found; };
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), scripts(w), w.wakes], [{ cj_a: 'done' }, ['cm_one'], 1, ['cj_a']]);
});

test('stopped while the machine is asked to stay awake: the cancel goes out at once, not after the next pause', async () => {
  const w = world(undefined, { plan: () => ({ ms: 220 * MIN }) }); const machine = w.at('cm_one'); const send = machine.send.bind(machine);
  machine.send = async (to, text) => { await send(to, text); if (machine.sent.at(-1)!.modes.includes('wait')) { machine.send = send; w.jobs.stop('cj_a'); } };
  w.jobs.add(jobRow('cj_a', { minutes: 230, at: w.clock.at }));
  await w.clock.run(MIN);
  const [wait, cancel] = machine.sent.slice(-2);
  assert.deepEqual([wait.modes, cancel.modes, cancel.at - wait.at < 1_000], [['wait'], ['cancel'], true]);
  await w.clock.run(5 * MIN);
  assert.deepEqual(w.states(), { cj_a: 'stopped' });
});

test('a told job that goes on is no longer said to stand still: on the same machine, or when another one can take it', async () => {
  const w = world();
  w.turn('acc_one', 'off');
  w.add('cj_a');
  await w.clock.run(20 * MIN);
  assert.deepEqual([w.held, w.freed, w.jobs.openFor('ag_one', 'task_one')], [['cj_a'], [], false]);
  w.turn('acc_one', 'on');
  assert.deepEqual([w.freed, w.jobs.get('cj_a')!.held, w.jobs.openFor('ag_one', 'task_one')], [['cj_a'], undefined, true], 'taken back at that moment');
  await w.clock.run(HOUR);
  assert.deepEqual([w.freed, w.wakes], [['cj_a'], ['cj_a']]);
  const two = world(PLANS());
  two.turn('acc_one', 'off'); two.turn('acc_two', 'off');
  two.add('cj_a');
  await two.clock.run(20 * MIN);
  assert.deepEqual([two.held, two.freed], [['cj_a'], []], 'told once, though both machines stand still');
  two.turn('acc_two', 'on');
  await two.clock.run(MIN);
  assert.deepEqual([two.freed, two.jobs.get('cj_a')!.held, two.states()], [['cj_a'], undefined, { cj_a: 'running' }]);
});
