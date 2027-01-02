// The bar of another device, read from the list of devices (ui/plugins/device-bar.ts): which PC keeps it, what can stand in it
// and in which order, and the whole bar a tick or a move sends.
// Owns: these assertions. Never: draws (plugin-other-device.test.ts), or tests what the runtime does with a bar.

import assert from 'node:assert/strict';
import test from 'node:test';
import { barThere, moved, ticked } from '../../../src/ui/plugins/device-bar.ts';
import { desk, device, kim, ownFolder, phone, there } from '../../helpers/plugin-devices.ts';

const rows = (bar: ReturnType<typeof barThere>) => bar?.rows.map(({ id, on }) => (on ? id : `${id} (off)`));

test('a PC keeps its own bar: its running dashboards in the order set for it, new ones behind them', () => {
  const attic = device('attic', {
    plugins: [there('tides'), there('notes'), ownFolder('garden'), there('old', { is: 'paused' }), there('gone', { is: 'absent' }), there('plain', { dashboard: false }), there('pocket', { devices: 'phone' }), there('big', { devices: 'pc' })],
    bars: [{ key: 'attic', off: ['notes'], order: ['garden', 'old', 'notes'] }],
  });
  const bar = barThere(attic, [desk, attic]);
  assert.deepEqual(rows(bar), ['garden', 'notes (off)', 'tides', 'big'], 'paused, removed, without a dashboard or for phones only: not in it');
  assert.deepEqual(bar?.order, ['garden', 'old', 'notes', 'tides', 'big'], 'a paused one keeps its place');
  assert.equal(bar?.waits, false);
  assert.deepEqual(rows(barThere(device('new', { plugins: [there('tides'), ownFolder('plain', { title: undefined })] }), [desk])), ['tides', 'plain']);
  assert.equal(barThere({ ...attic, bars: [{ key: 'attic', off: [], order: [], waits: true }] }, [attic])?.waits, true);
});

test('nobody sets the bar of somebody else', () => {
  assert.equal(barThere({ ...kim, plugins: [there('tides')] }, [desk, kim]), undefined);
});
