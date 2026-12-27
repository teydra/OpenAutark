// Read-back of expanded/selected state after an element step (computer/element-act.ts verify): an
// explicit state is required in both directions, and a vanished item never passes a selection check.
// Owns: these assertions only. Never: real screens or helpers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elementAct, type ElementActDeps } from '../../../src/runtime/computer/element-act.ts';
import { RefTable } from '../../../src/runtime/computer/tree.ts';
import { OwnWindows } from '../../../src/runtime/computer/own-windows.ts';

/** The step as the helper answers it: `element` is the read-back node, absent when the item is gone. */
async function check(expect: Record<string, boolean>, element: object | undefined): Promise<boolean | undefined> {
  const deps = { refs: () => new RefTable(), own: new OwnWindows({ now: () => 0 } as never), windows: { use: () => '' }, helper: () => ({ call: async () => ({ exists: !!element, element }) }) } as unknown as ElementActDeps;
  return (await elementAct(deps, { window: 42, name: 'June', action: 'invoke', expect } as never)).verified;
}
const folder = (expand: string) => ({ rid: '1.2', role: 'treeitem', name: 'June', patterns: ['expand'], expand });
const item = (extra: object = {}) => ({ rid: '1.3', role: 'listitem', name: 'June', patterns: ['select'], ...extra });

test('expanded:false passes only for a collapsed folder, not a partially expanded one', async () => {
  assert.equal(await check({ expanded: false }, folder('collapsed')), true);
  assert.equal(await check({ expanded: false }, folder('partiallyexpanded')), false);
  assert.equal(await check({ expanded: false }, folder('expanded')), false);
});

test('expanded:true passes only for an expanded folder', async () => {
  assert.equal(await check({ expanded: true }, folder('expanded')), true);
  assert.equal(await check({ expanded: true }, folder('partiallyexpanded')), false);
  assert.equal(await check({ expanded: true }, folder('collapsed')), false);
});

test('selected:false needs a live item: a vanished one fails, the helper-omitted false flag passes', async () => {
  assert.equal(await check({ selected: false }, undefined), false);
  assert.equal(await check({ selected: true }, undefined), false);
  assert.equal(await check({ selected: false }, item()), true);
  assert.equal(await check({ selected: true }, item({ selected: true })), true);
  assert.equal(await check({ selected: false }, item({ selected: true })), false);
});

test('gone:true still passes for a vanished item', async () => {
  assert.equal(await check({ gone: true }, undefined), true);
});
