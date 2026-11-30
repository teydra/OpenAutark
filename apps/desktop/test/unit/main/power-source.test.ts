// Main reports the power source to the runtime's one keep-awake rule (Einfach-Runde 2, point 19): at once and at every
// real change; an unreadable source counts as mains; the stop takes the listeners back; RuntimeHost replays the last
// source to a runtime that starts later, like the main-produced events.
// Owns: checks of main/power-source.ts and the power-source replay. Never: electron.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMainMessage } from '../../../src/shared/api/host-bridge.ts';
import { powerSourceOf, reportPowerSource, type PowerMonitorLike } from '../../../src/main/power-source.ts';

function monitor(battery: boolean | 'broken') {
  const state = { battery, listeners: new Map<string, () => void>() };
  const like: PowerMonitorLike = {
    isOnBatteryPower: () => { if (state.battery === 'broken') throw new Error('no power info'); return state.battery; },
    on: (event, listener) => { state.listeners.set(event, listener); },
    removeListener: (event) => { state.listeners.delete(event); },
  };
  const plug = (battery: boolean) => { state.battery = battery; state.listeners.get(battery ? 'on-battery' : 'on-ac')?.(); };
  return { state, like, plug };
}

test('reports the source at once and each real change; no hold of its own', () => {
  const m = monitor(false);
  const seen: string[] = [];
  const stop = reportPowerSource(m.like, (source) => seen.push(source));
  assert.deepEqual(seen, ['ac']);
  m.plug(true);
  m.plug(true);
  m.plug(false);
  assert.deepEqual(seen, ['ac', 'battery', 'ac'], 'a repeated event is no change');
  stop();
  assert.equal(m.state.listeners.size, 0, 'the stop takes the listeners back');
});

test('an unreadable source counts as mains', () => {
  assert.equal(powerSourceOf(monitor('broken').like), 'ac');
  assert.equal(powerSourceOf(monitor(true).like), 'battery');
});

test('the runtime parses the power source as a power message', () => {
  assert.deepEqual(parseMainMessage({ type: 'power', event: 'ac' }), { type: 'power', event: 'ac' });
  assert.deepEqual(parseMainMessage({ type: 'power', event: 'battery' }), { type: 'power', event: 'battery' });
});
