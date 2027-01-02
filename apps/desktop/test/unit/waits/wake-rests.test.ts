// What holds an alarm back (waits/service.ts): turns without any effect in a row (agents/rhythm.ts counts them for every agent), and
// a person's Stop or pause of the agent. What came due meanwhile rings once it may. What an agent waits for is never slowed down.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goOn } from '../../../src/runtime/agents/go-on.ts';
import { GO_ON_KEY } from '../../../src/runtime/security/full-autark.ts';
import { signFullAutark } from '../../../src/runtime/security/full-autark.ts';
import { keepWait } from '../../../src/runtime/waits/record.ts';
import { wakeRig } from './wake-rig.ts';

const MINUTE = 60_000;
const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];

function rig(t: Parameters<typeof wakeRig>[0], on = true) {
  const r = wakeRig(t);
  if (on) signFullAutark(r.s, DRAWN, 1);
  const ended = (patch: { effect?: boolean; asked?: boolean } = {}) => goOn(r.s, { agentId: 'ag_ava', runId: 'run_0', stop: 'done', stopped: false, aside: false, effect: patch.effect ?? false, ...(patch.asked ? { asked: r.s.clock.now() } : {}) });
  const read = () => r.s.wakes.done(r.s.wakes.claim('ag_ava').map((wake) => wake.id));
  /** How long the alarm it just set for in one minute really takes, in minutes. */
  const sleeps = async (patch: { effect?: boolean; asked?: boolean } = {}) => {
    await r.call({ at: '1m', note: 'look again' });
    ended(patch);
    r.s.wakes.cancelKey!('ag_ava', GO_ON_KEY); // the line of Full Autark has its own test (agents/go-on.test.ts)
    const mins = Math.round((r.list()[0].at! - r.s.clock.now()) / MINUTE);
    return mins;
  };
  return { ...r, ended, read, sleeps };
}

test('five empty rounds: the shortest sleep grows, and a person\'s message ends that', async (t) => {
  const r = rig(t);
  r.ended({ effect: true });
  const slept: number[] = [];
  for (let round = 0; round < 5; round++) {
    slept.push(await r.sleeps());
    await r.pass(slept.at(-1)! * MINUTE, MINUTE);
    assert.equal(r.notes().length, 1, `round ${round + 1}: it rang`);
    if (round === 4) assert.match(r.notes()[0], /look again\nIt was set for .*; several turns in a row without any effect made the shortest sleep longer\./);
    r.read();
  }
  assert.deepEqual(slept, [1, 2, 4, 8, 16]);
  assert.equal(await r.sleeps({ asked: true }), 1);
  await r.pass(MINUTE);
  assert.doesNotMatch(r.notes()[0], /It was set for/);
});

test('an alarm moved later is back at its own time as soon as a turn has an effect', async (t) => {
  const r = rig(t);
  for (let i = 0; i < 4; i++) { r.ended(); r.clock.tick(); }
  assert.equal(await r.sleeps(), 16);
  r.ended({ effect: true });
  assert.equal(Math.round((r.list()[0].at! - r.s.clock.now()) / MINUTE), 1);
  assert.equal(r.list()[0].wished, undefined);
});

test('what it set before the round keeps its time; one that rings every few minutes does not go round', async (t) => {
  const r = rig(t);
  await r.call({ at: '3m', note: 'the call' });
  await r.call({ every: '1m', note: 'poll' });
  r.ended({ effect: true });
  await r.pass(1000);
  for (let i = 0; i < 5; i++) { r.ended(); }
  const at = (note: string) => Math.round((r.list().find((wait) => wait.note === note)!.at! - r.s.clock.now()) / MINUTE);
  assert.equal(at('the call'), 3);
  assert.equal(at('poll'), 16);
});

test('what it waits for reaches it at once, however many rounds were empty', async (t) => {
  const r = rig(t, false);
  r.source.gives = () => 'same';
  for (let i = 0; i < 6; i++) r.ended();
  await r.call({ source: { tool: 'probe.read' }, note: 'the answer' });
  r.ended();
  r.source.gives = () => 'other';
  await r.pass(2 * MINUTE, 30_000);
  assert.match(r.notes()[0] ?? '', /the answer[\s\S]*other/);
});

test('what one task watches keeps only that task awake: other open work still gets its line', (t) => {
  const r = rig(t);
  const todo = (title: string) => r.s.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
  const page = todo('Watch the page');
  todo('Write the notes');
  r.read();
  keepWait(r.s.db, { id: `${page.id}:1`, agentId: 'ag_ava', taskId: page.id, mode: 'general', note: '', on: { folder: 'C:/in' }, everyMs: MINUTE, again: true, made: 1 }, 1);
  assert.equal(r.ended({ effect: true }), true);
  const [line] = r.s.wakes.list('ag_ava').map((wake) => wake.note);
  assert.match(line!, /"Write the notes"\.$/);
  assert.doesNotMatch(line!, /Watch the page/);
});

test('an agent outside Full Autark does not go round either: three empty alarm turns, each sleep longer, and no line', async (t) => {
  const r = rig(t, false);
  r.s.tasks.create({ title: 'Write the notes', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'human' });
  r.read();
  r.ended({ effect: true });
  const slept: number[] = [];
  for (let round = 0; round < 3; round++) {
    slept.push(await r.sleeps());
    await r.pass(slept.at(-1)! * MINUTE, MINUTE);
    assert.deepEqual(r.notes().map((note) => /look again/.test(note)), [true], 'the alarm, and nothing about open work');
    r.read();
  }
  assert.deepEqual(slept, [1, 2, 4]);
  assert.equal(await r.sleeps({ asked: true }), 1, 'a person\'s message makes it short again');
});

for (const [name, off, on] of [
  ['Stop', { stoppedAt: 1 }, { goesOnAt: 1 }],
  ['pause', { status: 'paused' }, { status: 'idle' }],
] as const) test(`the person's ${name} holds over an alarm; what came due meanwhile rings once when they let it go on`, async (t) => {
  const r = rig(t);
  await r.call({ at: '5m', note: 'the call' });
  await r.call({ every: '10m', note: 'the poll' });
  const put = (patch: Record<string, unknown>) => {
    const row = r.s.org.get('ag_ava')!;
    Object.assign(row, 'status' in patch ? patch : Object.fromEntries(Object.keys(patch).map((key) => [key, r.s.clock.now()])));
    r.s.bus.emit('agent.upserted', row as never);
  };
  put(off);
  await r.pass(60 * MINUTE, 5 * MINUTE);
  assert.deepEqual(r.notes(), [], 'nothing rings');
  assert.equal(r.list().length, 2, 'and nothing is lost');
  put(on);
  await r.pass(1000);
  assert.equal(r.notes().filter((note) => /the call/.test(note)).length, 1);
  assert.equal(r.notes().filter((note) => /the poll/.test(note)).length, 1);
  assert.deepEqual(r.list().map((wait) => wait.note), ['the poll']);
});
