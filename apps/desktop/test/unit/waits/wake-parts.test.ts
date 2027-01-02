// A part sets its own alarm (tools/builtin/wake.ts): it reaches the part and never the agent's main turn – at its next step
// while it works, as its next turn when its turn was over, and after a restart as before it.
// Owns: these checks over the real split service (splits/fixture.ts) and the real waits. Never: an engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeClock } from '../../../src/runtime/wakes/clock.ts';
import { Waits } from '../../../src/runtime/waits/service.ts';
import { wakeTools } from '../../../src/runtime/tools/builtin/wake.ts';
import { outputText } from '../../../src/runtime/tools/outputs.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { settle } from '../rpc/s1-helpers.ts';
import { CHAT, part, splitAndEnd, world, type World } from '../splits/fixture.ts';

/** The waits of this world with its clock, as the app starts them; `stop` is the app's end. */
function waitsOf(w: World) {
  const clock = new RuntimeClock(w.services, { timers: { set: () => 0, clear: () => {} } });
  const waits = new Waits(w.services).join(clock);
  Object.assign(w.services, { waits, scheduler: clock });
  clock.start();
  waits.start();
  return {
    pass: async (ms: number) => { w.clock.advance(ms); clock.tick(); await settle(); await settle(); },
    stop: async () => { waits.stop(); await clock.stop(); },
  };
}

const wakeMe = async (w: World, splitId: string, args: Record<string, unknown>) => outputText(await wakeTools[0].run(args, {
  agent: w.services.org.get('ag_ava'), runId: w.lanes.lanes.get(splitId)!.runId, conversationId: CHAT, mode: 'manager', services: w.services,
  signal: new AbortController().signal, status: () => {}, split: { splitId },
} as unknown as ToolContext));

const statusOf = (w: World, id: string) => w.splits.get(id)!.split.status;
const inputOf = (w: World) => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');

test('a part that sleeps until its alarm is not ended, and goes on when it rings; the main turn is not woken', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const live = waitsOf(w);
  await wakeMe(w, a, { at: '+20m', note: 'Look at the build again' });
  w.lanes.end(a, 'done', { answer: 'I sleep until the build is through.' });
  assert.equal(statusOf(w, a), 'queued', 'it waits, it has not ended');

  const before = w.lanes.started.length;
  await live.pass(19 * 60_000);
  assert.equal(w.lanes.started.length, before, 'not before its time');
  await live.pass(61_000);
  assert.equal(w.lanes.started.length, before + 1);
  assert.equal(w.lanes.started.at(-1), a, 'the part itself');
  assert.match(inputOf(w), /Look at the build again/);
  assert.equal(w.wakes.list('ag_ava').length, 0, 'its agent hears nothing of it');
  await live.stop();
});

test('a part at work reads its alarm at its next step', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const told: Array<{ runId: string; text: () => string }> = [];
  Object.assign(w.lanes, { tell: async (_agentId: string, runId: string, text: string | (() => string)) => { told.push({ runId, text: () => (typeof text === 'string' ? text : text()) }); return 'all'; } });
  const live = waitsOf(w);
  await wakeMe(w, a, { at: '+5m', note: 'Five minutes are over' });
  await live.pass(5 * 60_000 + 1000);
  assert.equal(told.length, 1);
  assert.equal(told[0].runId, w.lanes.lanes.get(a)!.runId, 'into its own running turn');
  assert.match(told[0].text(), /Five minutes are over/);
  assert.equal(w.wakes.list('ag_ava').length, 0);
  await live.stop();
});

test('an alarm of a part that came due while the app was closed rings at the start', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const first = waitsOf(w);
  await wakeMe(w, a, { at: '+10m', note: 'The upload is due' });
  w.lanes.end(a, 'done', { answer: 'I sleep.' });
  await first.stop();

  w.clock.advance(60 * 60_000);
  const before = w.lanes.started.length;
  const second = waitsOf(w);
  await second.pass(0);
  assert.equal(w.lanes.started.length, before + 1);
  assert.equal(w.lanes.started.at(-1), a);
  assert.match(inputOf(w), /The upload is due/);
  await second.stop();
});

test('a part that takes its alarm off and ends has ended', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const live = waitsOf(w);
  const text = await wakeMe(w, a, { at: '+20m', note: 'Look again' });
  await wakeMe(w, a, { off: /wt_\w+|\b\d+\.\d+\.\d+\b/.exec(text)![0] });
  w.lanes.end(a, 'done', { answer: 'All done.' });
  assert.equal(statusOf(w, a), 'done');
  await live.stop();
});
