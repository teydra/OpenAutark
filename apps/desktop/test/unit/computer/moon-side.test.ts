// A Windows program as the hands of a Moonwalk job (src/runtime/computer/moon-side.ts), with pretend windows and a pretend clock.
// Owns: how often a window is read around a step. Never: retests the loop, the rows of a reading, or a real window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoonPcSide, type PcHands } from '../../../src/runtime/computer/moon-side.ts';

/** One window with a button; the press shows its words after `late` ms. A reading takes `slow` ms. */
function rig({ late = 0, slow = 0 } = {}) {
  let now = 1000;
  let shows = Infinity;
  const at: number[] = [];
  const computer = {
    windows: async () => [{ hwnd: 7, title: 'Notes', process: 'Notes', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false }],
    nodes: async () => {
      at.push(now);
      now += slow;
      return { hwnd: 7, title: 'Notes', popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: 'Notes', rect: [0, 0, 800, 600] },
        { d: 1, p: 0, rid: '2', role: 'button', name: 'Save', rect: [10, 10, 80, 20], patterns: ['invoke'] },
        ...(at.at(-1)! >= shows ? [{ d: 1, p: 0, rid: '3', role: 'text', name: 'Saved', rect: [10, 40, 80, 20] }] : []),
      ] };
    },
    refTo: () => 'ref',
    act: async () => { shows = now + late; return {}; },
  } as unknown as PcHands;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now });
  const words = (screen: { nodes: { text?: string }[] } | null) => JSON.stringify(screen?.nodes ?? []);
  const press = async () => {
    const { screen } = await side.step({ still: true });
    const row = screen!.nodes.findIndex((node) => node.text === 'Save' || JSON.stringify(node).includes('"Save"'));
    now += 5000; // the model thinks
    await side.step({}); // the look right before a press
    at.length = 0;
    return side.step({ act: 'tap', row, seen: side['count'] as number });
  };
  return { side, at, words, press, pass: (ms: number) => { now += ms; } };
}

test('a step that showed what it did and stands still is not read again at once, but later it is', async () => {
  const { side, at, words, press, pass } = rig();
  assert.match(words((await press()).screen), /Saved/);
  assert.equal(at.length, 2);
  assert.match(words((await side.step({ still: true })).screen), /Saved/);
  await side.step({});
  assert.equal(at.length, 2);
  pass(400);
  await side.step({});
  assert.equal(at.length, 3);
});

test('a step that shows nothing yet is looked at further, so what comes late is found', async () => {
  const { side, words, press } = rig({ late: 250 });
  assert.doesNotMatch(words((await press()).screen), /Saved/);
  assert.match(words((await side.step({ still: true })).screen), /Saved/);
});

test('a window that takes long to read gets no pause on top', async () => {
  const { at, press } = rig({ slow: 400 });
  await press();
  assert.deepEqual(at.map((ms) => ms - at[0]!), [0, 400]);
});
