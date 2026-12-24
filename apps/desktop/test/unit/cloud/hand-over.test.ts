// 6.1.18: a job's way to its cloud machine while the internet, or only one of its two calls, fails: what may have arrived is never
// called "not sent" and never runs twice, what never arrives comes to an end, and a stop goes out although nothing can be seen.
// Owns: nothing in production (runtime/cloud/calls.ts, hand-over.ts). Never: a plan that is switched off for itself (plan-off.test.ts).

import assert from 'node:assert/strict';
import test from 'node:test';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { jobRow, offline, T0 } from './fake.ts';
import { HOUR, MIN, world } from './line-world.ts';

type World = ReturnType<typeof world>;
const modes = (w: World) => w.at('cm_one').sent.flatMap((message) => message.modes);
const why = (w: World, id = 'cj_a') => w.jobs.get(id)!.why;
const notInstalled = () => new CloudError('other', 'Claude Code is not installed on this PC.', { unsent: true });
/** Looks fail from now on; the answer lets them through again and says how many there were. */
const blind = (w: World) => {
  const machine = w.at('cm_one'); const look = machine.look.bind(machine); let looks = 0;
  machine.look = async () => { looks += 1; throw offline(); };
  return { looks: () => looks, over: () => { machine.look = look; } };
};
/** A job with a file of several messages, whose files go out first; its script has not left this PC. */
const filesOut = async () => {
  const w = world(undefined, { plan: () => ({ ms: 2 * MIN }) }); const read = w.reads();
  w.jobs.add(jobRow('cj_a', { files: [{ name: 'big.bin' }], minutes: 10, at: w.clock.at }));
  await w.clock.run(100);
  read[0].done(Buffer.alloc(6_000_000, 7));
  await w.clock.run(100);
  assert.deepEqual([w.states(), w.jobs.get('cj_a')!.unsent, modes(w).includes('put'), modes(w).includes('run')], [{ cj_a: 'sent' }, true, true, false]);
  return { w, read };
};

test('the machine took the script, but the call broke off and no later one gets through: the job is found there, runs once and is told once', async () => {
  for (const plan of ['on', 'off'] as const) for (const restarts of [false, true]) {
    const w = world(undefined, { plan: () => ({ ms: 10_000 }) }); const machine = w.at('cm_one'); const send = machine.send.bind(machine); let sends = 0;
    machine.send = async (to, text) => { sends += 1; if (sends === 1) await send(to, text); throw offline(); };
    w.add('cj_a');
    await w.clock.run(100);
    if (plan === 'off') w.turn('acc_one', 'off');
    if (restarts) w.restart();
    await w.clock.run(10 * MIN);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'done' }, ['cm_one'], ['cj_a']], `${plan} ${restarts}`);
  }
});

test('the script never arrived and cannot be sent again: that ends after a few tries, nobody says it was not sent, and the next job runs', async () => {
  const w = world(undefined, { plan: () => ({ ms: 10_000 }) }); const machine = w.at('cm_one'); const send = machine.send.bind(machine); let tries = 0;
  machine.deaf = 1;
  machine.send = async (to, text) => { if (w.states().cj_a !== 'sent' || !tries++) return send(to, text); throw offline(); };
  w.add('cj_a', 'cj_b');
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), why(w), w.ran('cj_a'), w.ran('cj_b'), w.wakes], [{ cj_a: 'failed', cj_b: 'done' }, 'no_answer', [], ['cm_one'], ['cj_a', 'cj_b']]);
  assert.ok(tries <= 8, `${tries} sends`);
});

test('stopped while no look gets through: the cancel goes out all the same, and "stopped" is said once the machine says so, also over a restart', async () => {
  for (const what of ['stop', 'stop all'] as const) for (const plan of ['on', 'off'] as const) for (const restarts of [false, true]) {
    const name = `${what}, plan ${plan}, restart ${restarts}`;
    const w = world(undefined, { plan: () => ({ ms: 20 * MIN }) });
    w.add('cj_a');
    await w.clock.run(100);
    if (plan === 'off') w.turn('acc_one', 'off');
    const dark = blind(w);
    await w.clock.run(10_000);
    if (what === 'stop') w.jobs.stop('cj_a'); else w.jobs.stopAll('Stop all');
    if (restarts) w.restart();
    await w.clock.run(2 * MIN);
    assert.deepEqual([modes(w).filter((mode) => mode === 'run').length, modes(w).includes('cancel'), w.states()], [1, true, { cj_a: 'sent' }], name);
    dark.over();
    await w.clock.run(10 * MIN);
    assert.deepEqual([w.states(), w.wakes, w.told], [{ cj_a: 'stopped' }, [], what === 'stop' ? [] : ['cj_a Stop all']], name);
  }
});

test('stopped while a hook waits there, which lets no cancel through: the job is watched to its end, also over restarts, and only then the next one goes out', async () => {
  for (const restarts of [0, 1, 2]) {
    const w = world(); const machine = w.at('cm_one'); machine.turnMs = 10_000;
    w.add('cj_a', 'cj_b');
    await w.clock.run(2 * MIN);
    assert.deepEqual([w.states(), modes(w).at(-1)], [{ cj_a: 'running', cj_b: 'queued' }, 'hold']);
    w.jobs.stop('cj_a');
    for (let i = 0; i < restarts; i += 1) { w.restart(); await w.clock.run(6 * MIN); }
    await w.clock.run(20 * MIN - (w.clock.at - T0));
    assert.deepEqual([w.states(), modes(w).includes('cancel'), modes(w).filter((mode) => mode === 'run').length], [{ cj_a: 'running', cj_b: 'queued' }, true, 1], `${restarts} restarts`);
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.ran('cj_b'), w.wakes], [{ cj_a: 'stopped', cj_b: 'done' }, ['cm_one'], ['cm_one'], ['cj_b']], `${restarts} restarts`);
  }
});

test('only its files are there, and the plan is switched on and off again while no look gets through: it waits for the plan; left on, it ends after a few tries', async () => {
  for (const again of [true, false]) {
    const { w } = await filesOut(); const machine = w.at('cm_one'); const look = machine.look.bind(machine); let looks = 0;
    w.turn('acc_one', 'off');
    await w.clock.run(MIN);
    machine.look = async () => { looks += 1; if (again && looks === 1) w.turn('acc_one', 'off'); throw offline(); };
    w.turn('acc_one', 'on');
    await w.clock.run(2 * HOUR);
    assert.deepEqual([w.states(), why(w), w.held, looks], again ? [{ cj_a: 'sent' }, undefined, ['cj_a'], 1] : [{ cj_a: 'failed' }, 'not_sent', [], 6]);
    if (!again) continue;
    machine.look = look; w.turn('acc_one', 'on');
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'done' }, ['cm_one'], ['cj_a']]);
  }
});

test('only its files are there and the plan is switched off: an hour without internet ends nothing, nothing is looked at, and it runs once the plan is on', async () => {
  for (const restarts of [false, true]) {
    const { w, read } = await filesOut();
    w.turn('acc_one', 'off');
    const dark = blind(w);
    if (restarts) w.restart();
    const before = dark.looks();
    await w.clock.run(HOUR);
    assert.ok(dark.looks() - before <= 1, `${dark.looks() - before} looks`);
    assert.deepEqual([w.states(), w.wakes, w.held], [{ cj_a: 'sent' }, [], ['cj_a']]);
    dark.over();
    w.turn('acc_one', 'on');
    if (restarts) { await w.clock.run(100); read[1].done(Buffer.alloc(6_000_000, 7)); }
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes, w.jobs.get('cj_a')!.unsent], [{ cj_a: 'done' }, ['cm_one'], ['cj_a'], undefined], `restart ${restarts}`);
  }
});

test('stopped when only its files are there: it is stopped at once, without a cancel or a look, also over a restart', async () => {
  for (const restarts of [false, true]) {
    const { w } = await filesOut();
    w.turn('acc_one', 'off');
    const dark = blind(w);
    await w.clock.run(10_000);
    const before = dark.looks();
    w.jobs.stop('cj_a');
    if (restarts) w.restart();
    await w.clock.run(1_000);
    assert.deepEqual([w.states(), modes(w).includes('cancel'), dark.looks() - before], [{ cj_a: 'stopped' }, false, 0], `restart ${restarts}`);
  }
});

test('a script that may be there, plan off and no internet: it is looked for till its time is over, not for ever, and nobody calls it lost meanwhile', async () => {
  for (const restarts of [false, true]) {
    const w = world(undefined, { plan: () => ({ ms: 2 * MIN }) }); w.at('cm_one').deaf = 1;
    w.jobs.add(jobRow('cj_a', { minutes: 10, at: w.clock.at }));
    await w.clock.run(100);
    w.turn('acc_one', 'off');
    await w.clock.run(10_000);
    const dark = blind(w);
    if (restarts) w.restart();
    await w.clock.run(HOUR);
    const looks = dark.looks();
    assert.ok(looks > 6 && looks < 40, `${looks} looks`);
    await w.clock.run(4 * HOUR);
    assert.ok(dark.looks() - looks <= 1, `${dark.looks() - looks} more looks`);
    assert.deepEqual([w.states(), w.wakes], [{ cj_a: 'sent' }, []], `restart ${restarts}`);
    dark.over(); w.turn('acc_one', 'on');
    await w.clock.run(HOUR);
    assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes], [{ cj_a: 'done' }, ['cm_one'], ['cj_a']], `restart ${restarts}`);
  }
});

test('a call that provably leaves nothing out: the job is "not sent" after a few tries, without a look', async () => {
  const w = world(); const machine = w.at('cm_one'); let sends = 0;
  machine.send = async () => { sends += 1; throw notInstalled(); };
  w.add('cj_a');
  await w.clock.run(10 * MIN);
  assert.deepEqual([w.states(), why(w), w.wakes, sends, machine.looks], [{ cj_a: 'failed' }, 'not_sent', ['cj_a'], 6, 0]);
  assert.match(w.jobs.get('cj_a')!.detail!, /not installed/);
});

test('after a send that may have arrived, one that left nothing out does not make the job "not sent"', async () => {
  const w = world(); const machine = w.at('cm_one'); let sends = 0;
  machine.send = async () => { sends += 1; throw sends === 1 ? offline() : notInstalled(); };
  w.add('cj_a');
  await w.clock.run(MIN);
  assert.deepEqual([w.states(), w.jobs.get('cj_a')!.sentAt, sends > 2], [{ cj_a: 'sent' }, T0, true], 'its time counts from the one that may have arrived');
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.wakes, why(w)], [{ cj_a: 'failed' }, ['cj_a'], 'no_answer']);
  assert.ok(sends <= 8 && machine.looks > sends, `${sends} sends, ${machine.looks} looks`);
});

test('the machine took the script, the call broke off, and then Claude Code is missing here for minutes: the job is looked for, and the next one waits for it', async () => {
  const w = world(); const machine = w.at('cm_one'); const send = machine.send.bind(machine); const look = machine.look.bind(machine); let sends = 0;
  const missing = () => w.clock.at < T0 + 3 * MIN;
  machine.send = async (to, text) => { sends += 1; if (sends === 1) { await send(to, text); throw offline(); } if (missing()) throw notInstalled(); return send(to, text); };
  machine.look = async () => { if (w.clock.at > T0 + 6_000 && missing()) throw notInstalled(); return look(); }; // the first look is too early to find it
  w.add('cj_a', 'cj_b');
  await w.clock.run(4 * MIN);
  assert.deepEqual([w.states(), w.wakes], [{ cj_a: 'running', cj_b: 'queued' }, []]);
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), w.ran('cj_b'), w.wakes], [{ cj_a: 'done', cj_b: 'done' }, ['cm_one'], ['cm_one'], ['cj_a', 'cj_b']]);
});

test('the message that keeps the machine awake arrives, though its call fails: the job\'s end is found and told', async () => {
  const w = world(undefined, { plan: () => ({ ms: 12 * MIN }) }); const machine = w.at('cm_one'); const send = machine.send.bind(machine);
  machine.send = async (to, text) => { await send(to, text); if (machine.sent.at(-1)!.modes.includes('wait')) throw offline(); };
  w.add('cj_a');
  await w.clock.run(HOUR);
  assert.deepEqual([w.states(), w.ran('cj_a'), w.wakes, modes(w).includes('wait')], [{ cj_a: 'done' }, ['cm_one'], ['cj_a'], true]);
});
