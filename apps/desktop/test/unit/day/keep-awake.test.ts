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

test('the rule: turns, or the switch with mains or queued night work', () => {
  const base = { turns: 0, switchOn: true, battery: false, night: false };
  assert.equal(awakeWhy(base), 'mains');
  assert.equal(awakeWhy({ ...base, battery: true }), undefined, 'the switch lets go on battery');
  assert.equal(awakeWhy({ ...base, battery: true, night: true }), 'night', 'queued night work holds on battery');
  assert.equal(awakeWhy({ ...base, switchOn: false, night: true }), undefined);
  assert.equal(awakeWhy({ ...base, switchOn: false, battery: true, turns: 1 }), 'turns', 'turns hold whatever the switch and the source');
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
