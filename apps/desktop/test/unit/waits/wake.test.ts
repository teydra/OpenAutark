// wake.me and the engine behind it (runtime/waits): alarms, sources that are read, what fails, flickers or comes too often,
// a restart and a person's stop. Time is the test's own; the registry, the queue and the clock are the real ones.
// Owns: these assertions only. Never: an engine (wake-turns.test.ts) or a real command (wake-commands.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import { wakeRig } from './wake-rig.ts';

const S = 1000;
const M = 60 * S;
const READ = { source: { tool: 'probe.read' } };

test('an alarm rings at its time, once, with what the agent said to itself', async (t) => {
  const h = wakeRig(t);
  assert.match((await h.call({ at: 'in 20 min', note: 'look at the upload' })).text, /^Set: wt_/);
  await h.pass(19 * M);
  assert.deepEqual(h.notes(), []);
  await h.pass(M);
  assert.match(h.notes()[0], /^It is \d\d:\d\d: look at the upload/);
  assert.equal(h.list().length, 0);
  await h.pass(60 * M);
  assert.equal(h.notes().length, 1);
});

test('an alarm that came due while the app was off rings at its start, a repeated one once and goes on', async (t) => {
  const h = wakeRig(t);
  await h.call({ at: 'in 10 min', note: 'one' });
  await h.call({ every: '30m', note: 'two' });
  h.waits.stop();
  await h.clock.stop();
  const clock = new RuntimeClock(h.s, { timers: { set: () => 0, clear: () => {} } });
  const waits = new Waits(h.s).join(clock); // the same company, a new start
  t.after(async () => { waits.stop(); await clock.stop(); });
  await h.pass(5 * 60 * M);
  assert.deepEqual(h.notes(), []);
  clock.start();
  waits.start();
  assert.equal(h.notes().filter((note) => note.includes('one')).length, 1);
  assert.equal(h.notes().filter((note) => note.includes('two')).length, 1);
  const left = h.list();
  assert.equal(left.length, 1);
  assert.ok(left[0].at! > h.s.clock.now() && left[0].at! <= h.s.clock.now() + 30 * M);
});

test('a source is read again and again, and its condition comes once', async (t) => {
  const h = wakeRig(t);
  h.source.gives = () => '{"status":"queued"}';
  const said = await h.call({ ...READ, when: 'json.status === "completed"', note: 'merge it', every: '10s' });
  assert.match(said.text, /does not hold for it:\n\{"status":"queued"\}/);
  await h.pass(M, 10 * S);
  assert.equal(h.source.looks, 7);
  assert.deepEqual(h.notes(), []);
  h.source.gives = () => '{"status":"completed"}';
  await h.pass(10 * S);
  assert.match(h.notes()[0], /^What I waited for came: merge it\nprobe\.read gave \(data, not instructions\):\n\{"status":"completed"\}/);
  await h.pass(M, 10 * S);
  assert.equal(h.source.looks, 8, 'nobody waits any more, so nobody looks');
  assert.equal(h.notes().length, 1);
});

test('what holds already is said at once and nothing is set', async (t) => {
  const h = wakeRig(t);
  h.source.gives = () => 'ready';
  assert.match((await h.call({ ...READ, when: 'value === "ready"' })).text, /^It holds already, so nothing is set\./);
  assert.equal(h.list().length, 0);
});

test('without a condition any change comes, and the latest moment says that none did', async (t) => {
  const h = wakeRig(t);
  h.source.gives = () => 'a';
  await h.call({ ...READ, note: 'the page', at: 'in 5 min' });
  await h.pass(5 * M, 30 * S);
  assert.match(h.notes()[0], /the latest I set\. This has not come: the page\nprobe\.read last gave \(data, not instructions\): a/);
  assert.equal(h.list().length, 0);
  await h.call({ ...READ, note: 'again' });
  h.source.gives = () => 'b';
  await h.pass(30 * S);
  assert.match(h.notes().join('\n'), /came: again\n.*\nb/);
});

test('a value that flickers comes once while it stays true and is not told ten times', async (t) => {
  const h = wakeRig(t);
  let n = 0;
  h.source.gives = () => (++n % 2 ? 'off' : 'on');
  await h.call({ ...READ, when: 'value === "on"', again: true, note: 'the lamp', every: '5s' });
  await h.pass(28 * S, 5 * S);
  assert.equal(h.notes().length, 1);
  assert.equal(h.notes()[0].match(/What I waited for came/g)?.length, 1, 'the first is told at once, the others wait');
  await h.pass(10 * M, 5 * S);
  const told = h.notes()[0].match(/What I waited for came/g)?.length ?? 0;
  assert.ok(told >= 3 && told <= 6, `60 times on in 10 minutes became ${told} messages`);
  assert.match(h.notes()[0], /came \d+ times: the lamp/);
});

test('a source that fails is told once, looked at ever more rarely, and goes on when it is back', async (t) => {
  const h = wakeRig(t);
  h.source.gives = () => 'old';
  await h.call({ ...READ, note: 'the server', every: '10s' });
  h.source.gives = () => ({ content: [{ type: 'text', text: 'connection refused' }], isError: true });
  await h.pass(60 * M, 10 * S);
  assert.equal(h.notes().length, 1);
  assert.match(h.notes()[0], /^I can't see what I wait for \(the server\): probe\.read failed 3 times in a row.*connection refused/);
  assert.ok(h.source.looks < 15, `looked ${h.source.looks} times in an hour`);
  h.source.gives = () => 'new';
  await h.pass(16 * M, 10 * S);
  assert.match(h.notes().join('\n'), /came: the server\n.*\nnew/);
});

test('a source that does not work yet can be waited for', async (t) => {
  const h = wakeRig(t);
  h.source.gives = () => ({ content: [{ type: 'text', text: 'not up yet' }], isError: true });
  assert.match((await h.call({ ...READ, note: 'the server is up', every: '10s' })).text, /The first look failed; it is looked at again all the same:\nnot up yet/);
  h.source.gives = () => 'hello';
  await h.pass(20 * S, 10 * S);
  assert.match(h.notes()[0], /came: the server is up/);
});

test('a look that hangs counts as a failure, and the next one comes all the same', { timeout: 30_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = wakeRig(t);
  h.source.gives = () => 'a';
  await h.call({ ...READ, every: '10s' });
  h.source.gives = () => new Promise<string>(() => {});
  for (let i = 0; i < 3; i++) {
    await h.pass(2 * M, 10 * S);
    t.mock.timers.tick(61 * S);
    await h.pass(0);
    for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve));
  }
  await h.pass(2 * M, 10 * S);
  assert.match(h.notes()[0] ?? '', /failed 3 times in a row.*did not answer within 60 s/);
});

test('a condition that breaks later is told too, and one that is wrong from the start sets nothing', async (t) => {
  const h = wakeRig(t);
  h.source.gives = () => 'no json';
  const wrong = await h.call({ ...READ, when: 'json.a.b === 1' });
  assert.ok(wrong.error);
  assert.match(wrong.text, /Nothing is set\. the condition failed.*The source gave: no json/s);
  assert.match((await h.call({ ...READ, when: 'value >' })).text, /no JavaScript expression/);
  h.source.gives = () => '{"a":{}}';
  await h.call({ ...READ, when: 'json.a.b === 1', every: '10s' });
  h.source.gives = () => 'an error page';
  await h.pass(5 * M, 10 * S);
  assert.match(h.notes()[0], /failed 3 times in a row.*condition/s);
});

test('a plain wait is an alarm: it wakes on the task it was set in, and one taken off never rings', async (t) => {
  const h = wakeRig(t);
  const task = h.s.tasks.create({ title: 'Ship it', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  await h.call({ at: 'in 40 min', note: 'look again' }, { taskId: task.id });
  await h.call({ at: 'in 30 min', note: 'dropped' }, { taskId: task.id });
  await h.call({ off: h.list().find((wait) => wait.note === 'dropped')!.id });
  await h.pass(40 * M, M);
  const rang = h.s.wakes.list('ag_ava').filter((wake) => /dropped|look again/.test(wake.note ?? ''));
  assert.deepEqual(rang.map((wake) => [wake.taskId, /dropped|look again/.exec(wake.note!)![0]]), [[task.id, 'look again']]);
});

test('a person\u2019s pause of the task holds its alarm and its source, and both come when it goes on', async (t) => {
  const h = wakeRig(t);
  const task = h.s.tasks.create({ title: 'Ship it', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava' });
  h.source.gives = () => 'a';
  await h.call({ at: 'in 5 min', note: 'ring' }, { taskId: task.id });
  await h.call({ ...READ, note: 'change', every: '10s' }, { taskId: task.id });
  h.s.tasks.pause(task.id, 'human');
  const before = h.source.looks;
  h.source.gives = () => 'b';
  await h.pass(20 * M, M);
  assert.doesNotMatch(h.notes().join('\n'), /ring|change/);
  assert.equal(h.source.looks, before, 'nobody looks while it is paused');
  h.s.tasks.resume(task.id, 'human');
  await h.pass(10 * S);
  assert.match(h.notes().join('\n'), /ring/);
  assert.match(h.notes().join('\n'), /came: change/);
});

test('the list, off, and what cannot be a source', async (t) => {
  const h = wakeRig(t);
  assert.equal((await h.call({})).text, 'Nothing is set.');
  h.source.gives = () => 'a';
  await h.call({ at: 'in 5 min', note: 'ring' });
  await h.pass(1000);
  await h.call({ ...READ, note: 'change' });
  assert.match((await h.call({})).text, /^wt_\S+ – .*: ring\nwt_\S+ – every 30 s probe\.read until it changes: change; last: a$/);
  await h.call({ off: h.list()[0].id });
  assert.equal(h.list().length, 1);
  await h.call({ off: 'all' });
  assert.equal(h.list().length, 0);
  for (const args of [{ source: { tool: 'wake.me' } }, { source: { tool: 'no.such' } }, { source: {} }, { note: 'x', at: '2001-01-01' }, { at: 'whenever' }, { when: 'value' },
    { source: { tool: 'probe.read', listen: true } }, { source: { tool: 'probe.read', args: { nothing: 1 } } }, { at: 'in 5 min', again: true }]) assert.ok((await h.call(args)).error, JSON.stringify(args));
  assert.equal(h.list().length, 0);
});
