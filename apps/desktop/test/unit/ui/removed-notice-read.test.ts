// The PC's own window reads whether this device was removed from its company at every start (src/ui/shell/removed-notice.ts).
// It shows no code then, and says so: a plain read opens the linking window for 15 minutes, which asks the home router and, on a
// Mac, raises the question about the local network, on a PC without any other device (1.1.2027).
// Owns: this assertion. Never: what the runtime does with it (rpc/join-codes.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

// The window's bridge has to be there before the page's modules load (src/ui/lib/platform.ts)
Object.assign(globalThis, { window: Object.assign(new EventTarget(), { workforce: { connect: () => undefined, platform: 'darwin' } }) });
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { registerRemovedNotice } = await import('../../../src/ui/shell/removed-notice.ts');

test('the notice reads the state without saying that codes are on screen, at the start and after a reconnect', (t) => {
  const asked: unknown[][] = [];
  const opens: Array<() => void> = [];
  t.mock.method(rpc, 'call', (...args: unknown[]) => { asked.push(args); return Promise.resolve({}); });
  t.mock.method(rpc, 'onOpen', (run: () => void) => { opens.push(run); return () => undefined; });
  const remove = registerRemovedNotice(() => undefined, () => undefined);
  for (const run of opens) run();
  assert.deepEqual(asked, [['remote.state', { codes: false }], ['remote.state', { codes: false }]]);
  remove();
});
