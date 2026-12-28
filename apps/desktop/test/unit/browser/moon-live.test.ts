// The list of running Moonwalk jobs a person sees (src/runtime/browser/moon-live.ts), with a hand-moved clock.
// Owns: which jobs stand in it, how often it speaks, and that a stop reaches the right one. Never: a real job or timer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Timers } from '../../../src/runtime/flow/timers.ts';
import { MOON_STEP_EVERY_MS, MOON_STOPPED, MoonLive } from '../../../src/runtime/browser/moon-live.ts';
import type { MoonwalkEnd, MoonwalkState } from '../../../src/shared/model/moonwalk.ts';

const END: MoonwalkEnd = { kind: 'answer', text: 'Three.', did: [], ms: 5 };

function rig() {
  const due: Array<{ fn: () => void; ms: number; id: number }> = [];
  let next = 1;
  const timers: Timers = {
    set: (fn, ms) => { const id = next++; due.push({ fn, ms, id }); return id; },
    clear: (handle) => { const at = due.findIndex((x) => x.id === handle); if (at >= 0) due.splice(at, 1); },
  };
  const clock = { now: 1000 };
  const sent: MoonwalkState[] = [];
  const live = new MoonLive({ now: () => clock.now, emit: (state) => sent.push(state), timers });
  return { live, clock, sent, due };
}

test('steps reach the window at most once in the interval, with the latest one', () => {
  const { live, clock, sent, due } = rig();
  const job = live.begin({ agentId: 'ag_ada', agent: 'Ada', tab: 'web-1', step: 'reading shop.example' });
  assert.deepEqual(sent[0]!.jobs, [{ id: 'moon-1', agentId: 'ag_ada', agent: 'Ada', tab: 'web-1', step: 'reading shop.example', startedAt: 1000 }]);
  clock.now += 10;
  job.step('pressing "A"');
  job.step('pressing "B"');
  job.step('pressing "B"');
  assert.equal(sent.length, 1);
  assert.equal(due.length, 1);
  assert.equal(due[0]!.ms, MOON_STEP_EVERY_MS - 10);
  clock.now += due[0]!.ms;
  due.shift()!.fn();
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.jobs[0]!.step, 'pressing "B"');
  clock.now += MOON_STEP_EVERY_MS;
  job.step('scrolling');
  assert.equal(sent.length, 3, 'after a quiet moment a step is told at once');
  assert.equal(due.length, 0);
});

test('an agent\'s job leaves the list at its end, the person\'s stays with its answer until they close it or start the next', () => {
  const { live, sent, due } = rig();
  const agents = live.begin({ agentId: 'ag_ada', agent: 'Ada', step: 'a' });
  const mine = live.begin({ job: 'How many?', step: 'b' });
  assert.equal(live.mine()?.job, 'How many?');
  agents.step('c'); // still waiting for its turn when the job ends
  agents.end(END);
  mine.end(END);
  mine.step('late');
  mine.end();
  assert.equal(due.length, 0);
  assert.deepEqual(live.state().jobs.map((x) => [x.job, x.step, x.end?.text]), [['How many?', 'b', 'Three.']]);
  assert.equal(live.mine(), undefined, 'the next job may start');
  live.begin({ job: 'And closed?', step: 'd' }).end(END);
  assert.deepEqual(live.state().jobs.map((x) => x.job), ['And closed?']);
  live.clear();
  assert.deepEqual(live.state().jobs, []);
  const told = sent.length;
  live.clear();
  assert.equal(sent.length, told, 'nothing to clear, nothing to tell');
  assert.ok(sent.every((state, i) => i === 0 || state.at > sent[i - 1]!.at), 'a later state always counts as later');
});

test('a stop reaches the job that was meant, or all of them, and none that is over', () => {
  const { live } = rig();
  const one = live.begin({ agentId: 'ag_ada', agent: 'Ada', step: 'a' });
  const two = live.begin({ job: 'x', step: 'b' });
  assert.equal(live.stop('moon-9'), false);
  assert.equal(live.stop(one.id), true);
  assert.deepEqual([one.signal.aborted, two.signal.aborted], [true, false]);
  assert.equal((one.signal.reason as { code: string; message: string }).code, 'cancelled');
  assert.equal((one.signal.reason as Error).message, MOON_STOPPED);
  one.end();
  assert.equal(live.stop(), true);
  assert.equal(two.signal.aborted, true);
  two.end(END);
  assert.equal(live.stop(), false);
});

test('what the window gets can not change the list, and a listener that fails does not stop a job', () => {
  const { live } = rig();
  live.begin({ job: 'x', step: 'b' });
  live.state().jobs[0]!.step = 'changed';
  assert.equal(live.state().jobs[0]!.step, 'b');
  const broken = new MoonLive({ now: () => 1, emit: () => { throw new Error('gone'); } });
  assert.doesNotThrow(() => broken.begin({ job: 'x', step: 'b' }).end());
});

test('words during the look before a press hold it back, "ok" lets it go, and "stop" alone ends the job', async () => {
  const { live, due } = rig();
  const job = live.begin({ job: 'Write to Tom', step: 'a' });
  assert.equal(live.say(job.id, 'and to Ada'), false, 'it takes no words yet');
  const heard: string[] = [];
  job.listen((text) => heard.push(text));
  const changed = job.review('press "Send"', 5000);
  assert.equal(live.say(job.id, 'No, write tomorrow instead.'), true);
  assert.equal(await changed, false);
  const fine = job.review('press "Send"', 5000);
  live.say(job.id, 'Ok.');
  assert.equal(await fine, true);
  assert.deepEqual(heard, ['No, write tomorrow instead.']);
  const waited = job.review('press "Send"', 5000);
  due.at(-1)!.fn();
  assert.equal(await waited, true);
  assert.equal(live.state().jobs[0]!.review, undefined);
  live.say(job.id, 'Stopp!');
  assert.equal(job.signal.aborted, true);
});

test('words said before the job can take them are kept and reach it in order', () => {
  const { live } = rig();
  const job = live.begin({ job: 'Can you please', step: 'listening' });
  job.listen();
  live.say(job.id, 'open Notepad');
  live.say(job.id, 'and write milk');
  const got: string[] = [];
  job.listen((text) => got.push(text));
  live.say(job.id, 'and eggs');
  assert.deepEqual(got, ['open Notepad', 'and write milk', 'and eggs']);
  job.order('Can you please open Notepad');
  assert.equal(live.mine()!.job, 'Can you please open Notepad');
});

test('what a job took and did not work on comes back before later words, and once nothing is left it takes no more', () => {
  const { live } = rig();
  const job = live.begin({ job: 'Write milk', step: 'a' });
  job.listen(() => {});
  job.listen(undefined, ['and eggs']);
  assert.equal(live.say(job.id, 'and bread'), true);
  assert.equal(job.late(), 'and eggs\nand bread');
  assert.equal(live.say(job.id, 'and tea'), true, 'its next order takes words too');
  assert.equal(job.late(), 'and tea');
  assert.equal(job.late(), '');
  assert.equal(live.say(job.id, 'and salt'), false, 'nobody is told theirs arrived');
});
