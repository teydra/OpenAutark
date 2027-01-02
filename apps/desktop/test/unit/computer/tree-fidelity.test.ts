// Tree line fidelity (computer/tree.ts): the printed click point stays inside the element's own pixels
// (a one-pixel divider at x=100 reads @100, not @101) and a field value keeps its literal spaces
// (two different folder paths never read alike) while a line stays one line.
// Owns: these assertions only. Never: real screens or helpers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeLine, type UiNode } from '../../../src/runtime/computer/tree.ts';

const line = (node: Partial<UiNode>) => nodeLine({ d: 0, p: -1, rid: '1.2', role: 'button', ...node }, 'e1');

test('the point of a one-pixel divider lies inside it', () => {
  assert.ok(line({ role: 'separator', name: 'Resize', rect: [100, 50, 1, 20] }).endsWith('@100,60'));
  assert.ok(line({ name: 'Thin', rect: [10, 7, 20, 1] }).endsWith('@20,7'));
});

test('a field value keeps its literal spaces', () => {
  const one = line({ role: 'edit', name: 'Folder', value: 'D:\\June Reports' });
  const two = line({ role: 'edit', name: 'Folder', value: 'D:\\June  Reports' });
  assert.notEqual(one, two);
  assert.equal(two, '- edit "Folder" [ref=e1] = "D:\\June  Reports"');
  assert.equal(line({ role: 'edit', name: 'Folder', value: 'June Reports' }), '- edit "Folder" [ref=e1] = "June Reports"');
});

test('secret fields stay masked', () => {
  const text = line({ role: 'edit', name: 'Password', value: 'hunter  two' });
  assert.ok(!text.includes('hunter'));
});
