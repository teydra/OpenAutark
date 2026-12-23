// What a call shows of this PC (src/main/capture-source.ts): one named screen or window, or an area – and a plain answer instead of
// a guess when the words fit no window, or several.
// Owns: these assertions only. Never: a real screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSource, type CaptureSourceDeps } from '../../../src/main/capture-source.ts';

const screens = [
  { display: { id: 11 }, area: { x: 0, y: 0, width: 1920, height: 1080 } },
  { display: { id: 22 }, area: { x: 1920, y: 0, width: 1280, height: 720 } },
];
const windows = ['Offer – Google Chrome', 'Offer', 'Plan – Google Chrome', 'Notes'];
const deps = {
  screens: () => screens,
  getSources: async ({ types }: { types: string[] }) => (types.includes('window') ? windows.map((name, i) => ({ id: `window:${i}:0`, name, display_id: '' })) : screens.map((screen) => ({ id: `screen:${screen.display.id}:0`, name: 'Screen', display_id: String(screen.display.id) }))),
} as unknown as CaptureSourceDeps;

test('a window is found by a part of its title, an exact title wins, and words that fit several ask for more', async () => {
  assert.equal((await pickSource(deps, { window: 'notes' })).source.name, 'Notes');
  assert.equal((await pickSource(deps, { window: 'offer' })).source.name, 'Offer');
  await assert.rejects(pickSource(deps, { window: 'chrome' }), /Several open windows have "chrome" in their title: Offer – Google Chrome \| Plan – Google Chrome/);
  await assert.rejects(pickSource(deps, { window: 'invoice' }), /Notes/, 'what is open is named');
});

test('a screen by its number, an area cut out of the screen it is on', async () => {
  const second = await pickSource(deps, { screen: 1 });
  assert.equal(second.source.display_id, '22');
  assert.equal(second.crop, null);
  const area = await pickSource(deps, { area: { x: 2000, y: 100, width: 640, height: 360 } });
  assert.equal(area.source.display_id, '22');
  assert.deepEqual(area.crop, { x: 80 / 1280, y: 100 / 720, width: 0.5, height: 0.5 }, 'only the area is shown');
  await assert.rejects(pickSource(deps, { screen: 2 }), /There is no screen 2/);
});
