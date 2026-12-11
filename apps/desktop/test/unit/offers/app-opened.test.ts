// The page tells the PC once per opening (ui/lib/app-opened.ts): at the first connection and when it comes back to the
// front – never for a reconnect while it stayed there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportAppOpened } from '../../../src/ui/lib/app-opened.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

test('once per opening, only with a connection and in front', (t) => {
  const calls: string[] = [];
  t.mock.method(rpc, 'call', async (method: string) => { calls.push(method); return { ok: true }; });
  const status = rpc.status as unknown as { value: string };
  const was = status.value;
  let seen: () => void = () => undefined;
  const doc = { visibilityState: 'visible' as 'visible' | 'hidden', addEventListener: (_: string, fn: () => void) => { seen = fn; }, removeEventListener: () => undefined };
  status.value = 'connecting';
  const stop = reportAppOpened(doc as never);
  t.after(() => { stop(); status.value = was; });
  assert.deepEqual(calls, [], 'no connection yet');
  status.value = 'open';
  assert.deepEqual(calls, ['ui.opened']);
  status.value = 'closed';
  status.value = 'open';
  assert.equal(calls.length, 1, 'a reconnect is no opening');
  doc.visibilityState = 'hidden';
  seen();
  assert.equal(calls.length, 1);
  doc.visibilityState = 'visible';
  seen();
  assert.equal(calls.length, 2, 'back to the front');
});
