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

test('a phone looks through a PC: the bar lies there, with the plugins of that PC that fit a phone', () => {
  const plugins = [there('tides'), there('big', { devices: 'pc' }), there('pocket', { devices: 'phone' })];
  const here = { ...desk, plugins, bars: [{ key: 'desk', off: ['tides'], order: [] }, { key: 'phone', off: ['pocket'], order: ['pocket'] }] };
  const attic = device('attic', { plugins: [there('notes')] });
  assert.deepEqual(rows(barThere(phone, [here, attic, phone])), ['pocket (off)', 'tides'], 'it is linked here, so this PC keeps it');
  const web = device('web', { kind: 'web', install: 'no' });
  assert.deepEqual(rows(barThere(web, [here, web])), ['tides', 'big'], 'a browser counts as a PC');

  const { id: _, ...elsewhere } = phone;
  const keeps = { ...attic, bars: [{ key: 'phone', off: [], order: ['notes'] }] };
  assert.deepEqual(rows(barThere(elsewhere, [here, keeps, device('barn', { plugins: [there('mail')] })])), ['notes'], 'linked to another PC, which said so');
  assert.deepEqual(rows(barThere(elsewhere, [desk, attic, device('barn', { plugins: [there('mail')] })])), ['notes', 'mail'], 'not said yet: any other PC of mine');
  assert.equal(barThere(elsewhere, [here, kim]), undefined, 'no PC of mine keeps it');
});

test('nobody sets the bar of somebody else', () => {
  assert.equal(barThere({ ...kim, plugins: [there('tides')] }, [desk, kim]), undefined);
});

test('a change sends the whole bar', () => {
  const bar = { off: ['notes'], order: ['garden', 'notes', 'tides'] };
  assert.deepEqual(ticked(bar, 'tides', false), { off: ['notes', 'tides'], order: bar.order });
  assert.deepEqual(ticked(bar, 'notes', true), { off: [], order: bar.order });
  assert.deepEqual(ticked(bar, 'notes', false), bar, 'twice is once');
  assert.deepEqual(moved(bar, 'tides', 'notes'), { off: ['notes'], order: ['garden', 'tides', 'notes'] });
  assert.deepEqual(moved(bar, 'garden', 'notes'), { off: ['notes'], order: ['notes', 'garden', 'tides'] });
  assert.equal(moved(bar, 'tides', 'tides'), undefined);
});
