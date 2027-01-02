// The condition of a wait is the agent's own code: what it sees, and that no mistake in it can stop the app.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aboutSteps, holds, readsCode, whenError, whichHold } from '../../../src/runtime/waits/when.ts';

test('a condition sees the text, the text before, the JSON in it and the exit code', async () => {
  assert.equal(await holds('value > 0.2', { value: '0.31' }), true);
  assert.equal(await holds('json.status === "completed"', { value: '{"status":"completed"}' }), true);
  assert.equal(await holds('json === undefined', { value: 'no json' }), true);
  assert.equal(await holds('code === 1', { value: '', code: 1 }), true);
  assert.equal(await holds('value !== before', { value: 'b', before: 'a' }), true);
  assert.deepEqual(await whichHold('/err/.test(value)', [{ value: 'ok' }, { value: 'err 1' }]), [false, true]);
  assert.deepEqual(await Promise.all(['1', '2', '3'].map((value) => holds('value === "2"', { value }))), [false, true, false], 'each gets its own answer');
});

test('without a condition it is the change that counts', async () => {
  assert.equal(await holds(undefined, { value: 'b', before: 'a' }), true);
  assert.equal(await holds(undefined, { value: 'a', before: 'a' }), false);
  assert.equal(await holds(undefined, { value: 'a' }), false);
  assert.equal(aboutSteps(undefined), true);
  assert.equal(aboutSteps('value !== before'), true);
  assert.equal(aboutSteps('value > 1'), false);
  assert.equal(readsCode('code !== 0'), true);
});

test('an endless loop ends by itself while the app goes on, a plain one and one put off into a promise', { timeout: 60_000 }, async () => {
  for (const when of [
    '(() => { for (;;); })()',
    'Promise.resolve().then(() => { for (;;); })',
    '(async () => { await null; for (;;); })()',
    '(() => { const next = () => Promise.resolve().then(next); next(); return true; })()',
  ]) {
    let ticks = 0;
    const app = setInterval(() => { ticks++; }, 20);
    try { await assert.rejects(holds(when, { value: 'x' }), /did not end within 5 s|needs more than 64 MB/, when); } finally { clearInterval(app); } // a chain of promises fills its memory first
    assert.ok(ticks > 10, `the app stood still: ${when}`);
    assert.equal(await holds('value === "x"', { value: 'x' }), true, 'the next condition is judged as always');
  }
});

test('one that eats memory ends alone', { timeout: 60_000 }, async () => {
  await assert.rejects(holds('(() => { const all = []; for (;;) all.push({ a: all.length }); })()', { value: 'x' }), /needs more than 64 MB/);
  assert.equal(await holds('value === "x"', { value: 'x' }), true);
});

test('the code reaches nothing of the app', async () => {
  for (const when of ['typeof process !== "undefined"', 'typeof require !== "undefined"', 'typeof fetch !== "undefined"', 'typeof setTimeout !== "undefined"']) assert.equal(await holds(when, { value: '' }), false, when);
  for (const when of [
    'this.constructor.constructor("return process")().pid > 0',
    'value.constructor.constructor("return process")().pid > 0',
    'import("node:fs").constructor.constructor("return process")().pid > 0',
    '(async () => {}).constructor("return process")() !== undefined',
  ]) await assert.rejects(holds(when, { value: '' }), /condition/, when);
});

test('a mistake in it is said in its own words', async () => {
  assert.match(whenError('value >') ?? '', /Unexpected/);
  assert.match(whenError('true); process.exit(); (true') ?? '', /./);
  assert.equal(whenError('json?.a?.b === 1 // done'), undefined);
  await assert.rejects(holds('json.status.name', { value: 'no json' }), /undefined/);
  await assert.rejects(holds('(() => { throw { get message() { throw 1; } }; })()', { value: '' }), /condition/);
  await assert.rejects(holds('(async () => false)()', { value: '' }), /promise/);
});
