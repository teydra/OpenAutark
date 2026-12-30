// The early look at the window in front (src/runtime/computer/moon-early.ts), with a pretend window.
// Owns: that only the newest look runs on, and which one the job gets. Never: retests what a look reads (moon-side.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { glanceAhead, takeGlance } from '../../../src/runtime/computer/moon-early.ts';
import type { PcHands } from '../../../src/runtime/computer/moon-side.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

test('a newer look ends the one still running, and the job gets the newer one', async () => {
  const services = { bus: { emit: () => {}, on: () => () => {} }, clock: { now: () => Date.now() } } as unknown as RuntimeServices;
  const signals: AbortSignal[] = [];
  const hands = (hangs: boolean) => ({
    windows: async () => [{ hwnd: 7, title: 'Notes', process: 'Notes', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false }],
    nodes: ({ signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      if (hangs) return new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
      return Promise.resolve({ hwnd: 7, title: 'Notes', popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: 'Notes', rect: [0, 0, 800, 600] },
        { d: 1, p: 0, rid: '2', role: 'button', name: 'Save', rect: [10, 10, 80, 20], patterns: ['invoke'] },
      ] });
    },
  }) as unknown as PcHands;
  glanceAhead(services, hands(true));
  while (!signals.length) await new Promise((go) => setImmediate(go));
  glanceAhead(services, hands(false));
  assert.equal(signals[0]!.aborted, true);
  const seen = await takeGlance(services);
  assert.match(JSON.stringify(seen?.reading.screen.nodes), /Save/);
  assert.equal(signals.at(-1)!.aborted, false);
  assert.equal(await takeGlance(services), undefined, 'taken once');
});