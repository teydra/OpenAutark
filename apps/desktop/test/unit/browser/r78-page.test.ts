// Round 78 A+B: an exact unnamed role lookup keeps its empty name, and a truncated snapshot reports what it really hid.
// Owns: these assertions. Never: a real page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, snapshotText } from '../../../src/runtime/browser/page.ts';

const rolePage = { getByRole: (role: string, options?: unknown) => ({ role, options: options ?? null }) } as never;

test('A: an exact empty name is forwarded, a missing name stays role-only', () => {
  assert.deepEqual(locate(rolePage, { role: 'button', name: '', exact: true }), { role: 'button', options: { name: '', exact: true } });
  assert.deepEqual(locate(rolePage, { role: 'button' }), { role: 'button', options: null });
  assert.deepEqual(locate(rolePage, { role: 'button', name: 'Save', exact: true }), { role: 'button', options: { name: 'Save', exact: true } });
});

test('B: the omitted count is measured from the cut actually used', async () => {
  const raw = `- heading "Orders"\n- text: ${'x'.repeat(24_000)}`;
  const snap = await snapshotText({ ariaSnapshot: async () => raw } as never);
  const shown = snap.text.split('\n…')[0];
  assert.equal(snap.truncated, true);
  assert.equal(shown, '- heading "Orders"');
  assert.match(snap.text, new RegExp(`${raw.length - shown.length} more characters`));
});

test('B: without a usable newline the cut is the limit; short snapshots stay whole', async () => {
  const flat = 'y'.repeat(30_000);
  const cut = await snapshotText({ ariaSnapshot: async () => flat } as never);
  assert.match(cut.text, /6000 more characters/);
  const small = await snapshotText({ ariaSnapshot: async () => '- link "A"' } as never);
  assert.deepEqual(small, { text: '- link "A"', truncated: false });
});
