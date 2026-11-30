// The one keep-awake rule (runtime/day/keep-awake.ts; Einfach-Runde 2, point 19, 30.11.2026 – before: three holders,
// main's on mains power, this night hold and each turn's):
//   awake = turns > 0 || (switch && (mains || (night && a wake due before morning)))
// The switch on mains holds all day and lets go on battery; on battery the night part holds from workEnd while work is
// queued, at most 10 h and not again that night; turns hold whatever the switch and the source say, and a freed slot
// taken at once never flaps the hold; 22:48 with switch, mains and a turn is one hold. No polling: one timer at most.
// Owns: checks of KeepAwake / nightOf / awakeWhy only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wallTime } from '../../../src/shared/text/when.ts';
import { KEEP_AWAKE_REASON, KeepAwake, awakeWhy, nightOf } from '../../../src/runtime/day/keep-awake.ts';
import type { PowerEvent } from '../../../src/shared/api/host-bridge.ts';
import type { DaySettings } from '../../../src/shared/model/day-settings.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { FakeTimers } from '../chat/harness.ts';
import { BERLIN, dayFixture } from './fixture.ts';

const wall = (date: string, clock: string) => wallTime(date, Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)), BERLIN);
const MON = '2026-10-26';
const turn: AgentActivity = { agentId: 'ag_x', runId: 'run_1', note: 'working', startedAt: 0 };
const other: AgentActivity = { agentId: 'ag_y', runId: 'run_2', note: 'working', startedAt: 0 };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function awake(now: number, options: { day?: Partial<DaySettings>; keepPcAwake?: boolean; source?: 'ac' | 'battery' } = {}) {
  const f = dayFixture({ now, day: options.day ?? {}, keepPcAwake: options.keepPcAwake ?? true });
  const timers = new FakeTimers();
  const keep = new KeepAwake(f.s, { timers });
  keep.start();
  const power = (event: PowerEvent) => { for (const listener of f.powerListeners) listener(event); };
  if (options.source) power(options.source);
  /** Moves the clock to the armed moment and fires it. */
  const fire = () => { const timer = timers.only(); assert.ok(timer); f.clock.advance(timer.ms); timers.fire(); };
  return { f, timers, keep, fire, power };
}

test('the night window: workEnd until the next planAt', () => {
  assert.equal(nightOf(wall(MON, '15:00'), BERLIN, '20:00', '06:00'), undefined);
  assert.deepEqual(nightOf(wall(MON, '22:00'), BERLIN, '20:00', '06:00'), { from: wall(MON, '20:00'), to: wall('2026-10-27', '06:00') });
  assert.deepEqual(nightOf(wall('2026-10-27', '03:00'), BERLIN, '20:00', '06:00'), { from: wall(MON, '20:00'), to: wall('2026-10-27', '06:00') });
});

test('the rule: turns, or the switch with mains or queued night work', () => {
  const base = { turns: 0, switchOn: true, battery: false, night: false };
  assert.equal(awakeWhy(base), 'mains');
  assert.equal(awakeWhy({ ...base, battery: true }), undefined, 'the switch lets go on battery');
  assert.equal(awakeWhy({ ...base, battery: true, night: true }), 'night', 'queued night work holds on battery');
  assert.equal(awakeWhy({ ...base, switchOn: false, night: true }), undefined);
  assert.equal(awakeWhy({ ...base, switchOn: false, battery: true, turns: 1 }), 'turns', 'turns hold whatever the switch and the source');
});

test('the switch on mains holds all day; battery lets go, mains holds again; an unknown source counts as mains', () => {
  const k = awake(wall(MON, '11:00'));
  assert.equal(k.keep.holding, true, 'no source heard yet: mains');
  k.power('battery');
  assert.equal(k.keep.holding, false);
  k.power('ac');
  assert.equal(k.keep.holding, true);
  assert.equal(k.f.awake(), 1, 'one hold');
  k.f.setKeepPcAwake(false);
  assert.equal(k.keep.holding, false, 'the switch off lets go');
  k.keep.stop();
});

test('22:48, switch on, mains, a turn running: one hold for all of it, not three', async () => {
  const k = awake(wall(MON, '22:48'), { source: 'ac' });
  k.f.wakes.wake({ agentId: 'ag_x', reason: 'task', dueAt: wall(MON, '23:30') });
  k.f.bus.emit('agent.activity', { active: [turn] });
  await tick();
  assert.equal(k.f.awake(), 1);
  assert.deepEqual(k.f.holds, [KEEP_AWAKE_REASON], 'one request to the host');
  k.power('battery');
  await tick();
  assert.equal(k.f.awake(), 1, 'on battery the turn and the queued night work still hold – the same one hold');
  assert.equal(k.f.holds.length, 1);
  k.keep.stop();
  assert.equal(k.f.awake(), 0);
});

test('on battery: work queued in the afternoon holds nothing by day, one hold from workEnd, gone when the queue is empty', () => {
  const k = awake(wall(MON, '15:00'), { source: 'battery' });
  k.f.wakes.wake({ agentId: 'ag_x', reason: 'task', dueAt: wall(MON, '21:00') });
  assert.equal(k.keep.holding, false);
  assert.equal(k.timers.only()?.ms, 5 * 60 * 60_000, 'one timer: the night\'s start');
  k.fire();
  assert.equal(k.keep.holding, true);
  assert.equal(k.f.awake(), 1);
  assert.equal(k.timers.only()?.ms, 10 * 60 * 60_000, 'until planAt (10 h at most)');
  k.f.wakes.cancel('ag_x');
  assert.equal(k.keep.holding, false);
  assert.equal(k.f.awake(), 0);
  k.f.wakes.wake({ agentId: 'ag_x', reason: 'task', dueAt: wall('2026-10-27', '07:00') });
  assert.equal(k.keep.holding, false, 'due after the morning: nothing to stay awake for');
});

test('turns hold whatever the switch and the source say; their end lets go; a freed slot taken at once never flaps', async () => {
  const k = awake(wall(MON, '11:00'), { keepPcAwake: false, source: 'battery' });
  assert.equal(k.keep.holding, false);
  k.f.bus.emit('agent.activity', { active: [turn] });
  await tick();
  assert.equal(k.keep.holding, true);
  k.f.bus.emit('agent.activity', { active: [] }); // a turn ended …
  k.f.bus.emit('agent.activity', { active: [other] }); // … and the freed slot was taken in the same tick
  await tick();
  assert.equal(k.keep.holding, true);
  assert.equal(k.f.holds.length, 1, 'never released in between');
  k.f.bus.emit('agent.activity', { active: [] });
  await tick();
  assert.equal(k.keep.holding, false);
  assert.equal(k.f.awake(), 0);
});

test('on battery: the night part holds at most 10 h, then not again that night; the switch switches it; stop lets go', () => {
  const k = awake(wall(MON, '20:00'), { day: { planAt: '08:00' }, source: 'battery' });
  k.f.wakes.wake({ agentId: 'ag_x', reason: 'retry', dueAt: wall('2026-10-27', '07:30') });
  assert.equal(k.keep.holding, true);
  assert.equal(k.timers.only()?.ms, 10 * 60 * 60_000);
  k.fire();
  assert.equal(k.keep.holding, false, '06:00: ten hours');
  k.f.wakes.wake({ agentId: 'ag_y', reason: 'task' });
  assert.equal(k.keep.holding, false, 'not again before the next evening');
  const off = awake(wall(MON, '21:00'), { keepPcAwake: false, source: 'battery' });
  off.f.wakes.wake({ agentId: 'ag_x', reason: 'task' });
  assert.equal(off.keep.holding, false);
  off.f.setKeepPcAwake(true);
  assert.equal(off.keep.holding, true);
  off.f.setKeepPcAwake(false);
  assert.equal(off.keep.holding, false, 'switching off releases queued-work standby hold');
  off.f.setKeepPcAwake(true);
  assert.equal(off.keep.holding, true);
  off.keep.stop();
  assert.equal(off.keep.holding, false);
  assert.equal(off.f.awake(), 0);
  assert.equal(off.timers.pending.length, 0);
});

test('a wake-up re-arms the one timer from the wall clock, also for the same edge', () => {
  const k = awake(wall(MON, '15:00'), { source: 'battery' });
  k.f.wakes.wake({ agentId: 'ag_x', reason: 'task', dueAt: wall(MON, '21:00') });
  const first = k.timers.only()!;
  assert.equal(first.ms, 5 * 60 * 60_000);
  k.f.clock.set(wall(MON, '19:30'));
  k.power('resume');
  const again = k.timers.only()!;
  assert.notEqual(again.id, first.id, 'a fresh timeout');
  assert.equal(again.ms, 30 * 60_000, 'the half hour left to workEnd');
  k.keep.stop();
});
