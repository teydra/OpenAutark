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

test('ordinary centers stay and offscreen or empty rects print no point', () => {
  assert.ok(line({ name: 'Save', rect: [100, 50, 20, 20] }).endsWith('@110,60'));
  assert.ok(line({ name: 'Odd', rect: [100, 50, 3, 3] }).endsWith('@102,52'));
  assert.ok(!line({ name: 'Away', rect: [100, 50, 20, 20], offscreen: true }).includes('@'));
  assert.ok(!line({ name: 'Empty', rect: [100, 50, 0, 20] }).includes('@'));
});

test('a field value keeps its literal spaces', () => {
  const one = line({ role: 'edit', name: 'Folder', value: 'D:\\June Reports' });
  const two = line({ role: 'edit', name: 'Folder', value: 'D:\\June  Reports' });
  assert.notEqual(one, two);
  assert.equal(two, '- edit "Folder" [ref=e1] = "D:\\June  Reports"');
  assert.equal(line({ role: 'edit', name: 'Folder', value: 'June Reports' }), '- edit "Folder" [ref=e1] = "June Reports"');
});

test('a multi-line value stays one line and labels still fold spaces', () => {
  const text = line({ role: 'edit', name: 'Notes   here', value: 'a\r\nb\tc  d\ne' });
  assert.equal(text, '- edit "Notes here" [ref=e1] = "a b c  d e"');
  assert.ok(!text.includes('\n'));
});

test('secret fields stay masked', () => {
  const text = line({ role: 'edit', name: 'Password', value: 'hunter  two' });
  assert.ok(!text.includes('hunter'));
});
