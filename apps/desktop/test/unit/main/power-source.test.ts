// Main reports the power source to the runtime's keep-awake rule (main/power-source.ts): at once and at every real change; the stop
// takes the listeners back.
// Owns: these assertions only. Never: Electron.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportPowerSource, type PowerMonitorLike } from '../../../src/main/power-source.ts';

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
