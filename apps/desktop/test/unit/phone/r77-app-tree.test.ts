// Round 77 G+H: a screen read at Android's node cap may be cut, and a label cut mid-symbol loses its pair half.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppPhones, safeNode } from '../../../src/runtime/phone/app-driver.ts';
import { recordingBus } from '../devices/fakes.ts';

const id = 'dev_phone0000001';

/** One ui_tree read answered with `nodes`. */
async function read(nodes: unknown[]) {
  const { bus } = recordingBus();
  const phones = new AppPhones({ bus, devices: () => [] });
  const requests: Array<{ id: string }> = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  bus.emit('phoneUse.attached', { deviceId: id, on: true, ready: true });
  const tree = phones.uiTree(id);
  bus.emit('phoneUse.reply', { deviceId: id, id: requests[0].id, result: { nodes } });
  const result = await tree;
  phones.stop();
  return result;
}

test('G: a reply at the app cap is truncated even when few rows render; a shorter one is not', async () => {
  const wrappers = (count: number) => Array.from({ length: count }, (_, i) => ({ pkg: 'org.example', parent: i ? 0 : -1, ...(i ? {} : { text: 'Notes' }) }));
  const capped = await read(wrappers(1500));
  assert.deepEqual([capped.nodes.length, capped.count, capped.truncated], [1500, 1, true]);
  assert.match(capped.text, /Notes/);
  const short = await read(wrappers(1499));
  assert.deepEqual([short.nodes.length, short.count, short.truncated], [1499, 1, false]);
});

test('H: a label cut inside a symbol loses the pair half, whoever cut it', async () => {
  const cut = ('x'.repeat(299) + '📦').slice(0, 300);
  assert.equal(cut.isWellFormed(), false);
  const label = (await read([{ pkg: 'org.example', text: cut }])).nodes[0].text as string;
  assert.deepEqual([label.isWellFormed(), label, label.length], [true, 'x'.repeat(299), 299]);
  assert.equal(safeNode({ text: 'ab\uD83D' }, 0).text, 'ab'); // already cut by the phone, shorter than the cap
  assert.equal(safeNode({ text: '\uD83D' }, 0).text, undefined);
  assert.equal(safeNode({ text: 'x📦', desc: 'y'.repeat(400) }, 0).text, 'x📦'); // an intact symbol stays
  assert.equal(safeNode({ desc: 'y'.repeat(400) }, 0).desc?.length, 300);
  assert.equal(safeNode({ id: 'i'.repeat(199) + '📦' }, 0).id, 'i'.repeat(199)); // the id's own cap of 200 cuts inside the symbol
});
