// A browser's small question over its page ("Translate this page?") is a window of its own, often the one in front: a Moonwalk job
// works in the page behind it and sees the question as a part of it. With pretend windows and a pretend clock.
// Owns: which window such a job is in and what it reads there. Never: retests the steps themselves (moon-side.test.ts) or opens a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWindow } from '../../../src/runtime/computer/helper-answers.ts';
import { MoonPcSide, type PcHands } from '../../../src/runtime/computer/moon-side.ts';

const PAGE = { hwnd: 1, title: 'Drum machine - Google Chrome', process: 'chrome', pid: 9, rect: [0, 0, 1600, 900], cls: 'Chrome_WidgetWin_1', button: 'Kick 1' };
const QUESTION = { hwnd: 2, title: 'Translate this page?', process: 'chrome', pid: 9, rect: [1150, 80, 380, 200], cls: 'Chrome_WidgetWin_1', button: 'Close' };
type Win = typeof PAGE;

/** Windows from front to back; the first one is in front. */
function rig(...start: Win[]) {
  let now = 1000;
  let open = start;
  let front = start[0]!.hwnd;
  const did: string[] = [];
  const looks: number[] = [];
  const nameOf = (hwnd: number): string => open.find((w) => w.hwnd === hwnd)!.title;
  const computer = {
    // As the helper sends them, so what the app keeps of a window is tested too.
    windows: async () => open.map(({ button: _, ...w }) => parseWindow({ ...w, minimized: false, foreground: w.hwnd === front, app: false })!),
    nodes: async ({ window }: { window: number }) => {
      looks.push(window);
      const { title, rect, button } = open.find((w) => w.hwnd === window)!;
      return { hwnd: window, title, popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: `${window}.0`, role: 'window', name: title, rect },
        { d: 1, p: 0, rid: `${window}.1`, role: 'pane', name: '', rect },
        { d: 2, p: 1, rid: `${window}.2`, role: 'button', name: button, rect: [rect[0]! + 20, rect[1]! + 20, 80, 30], patterns: ['invoke'] },
      ] };
    },
    refTo: ({ hwnd, name }: { hwnd: number; name: string }) => `${name} in ${hwnd}`,
    act: async ({ ref, action }: { ref: string; action: string }) => { did.push(`${action} ${ref}`); return {}; },
    focusWindow: async (hwnd: number) => { front = hwnd; did.push(`front ${nameOf(hwnd)}`); return { focused: true }; },
    key: async ({ combo }: { combo: string }) => { did.push(`${combo} to ${nameOf(front)}`); },
  } as unknown as PcHands;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now });
  const step = async (act: object = { still: true }) => { now += 5000; return (await side.step({ ...act, seen: side['count'] as number })).screen!; };
  const rowOf = (screen: { nodes: { text?: string }[] }, name: string) => screen.nodes.findIndex((node) => node.text === name);
  return { side, did, looks, step, rowOf, show: (...windows: Win[]) => { open = windows; front = windows[0]!.hwnd; } };
}

test('a job that starts while the browser asks something works in the page and can answer the question too', async () => {
  const { side, did, step, rowOf } = rig(QUESTION, PAGE);
  const screen = await step();
  assert.equal(side.place?.title, PAGE.title, 'the card names the page');
  assert.equal(screen.title, PAGE.title);
  assert.deepEqual(screen.covers?.map((cover) => cover.name), [QUESTION.title]);
  await step({ act: 'tap', row: rowOf(screen, 'Kick 1') });
  await step({ act: 'tap', row: rowOf(screen, 'Close') });
  await step({ act: 'key', keys: 'space' });
  assert.deepEqual(did, ['invoke Kick 1 in 1', 'invoke Close in 2', `front ${PAGE.title}`, `space to ${PAGE.title}`]);
});

test('a question that comes up during a job does not take the job out of its page, and is gone from it once closed', async () => {
  const { side, step, rowOf, show } = rig(PAGE);
  await step();
  show(QUESTION, PAGE);
  let screen = await step();
  assert.equal(side.place?.hwnd, PAGE.hwnd);
  assert.ok(rowOf(screen, 'Kick 1') >= 0 && rowOf(screen, 'Close') >= 0);
  show(PAGE);
  screen = await step();
  assert.ok(rowOf(screen, 'Kick 1') >= 0 && rowOf(screen, 'Close') < 0);
});

test('"open chrome" goes to the browser, not to its question', async () => {
  const { side, step } = rig({ ...PAGE, hwnd: 3, title: 'Notes', process: 'notepad', pid: 4, cls: 'Notepad' }, QUESTION, PAGE);
  await step({ act: 'open', app: 'Chrome' });
  assert.equal(side.place?.hwnd, PAGE.hwnd);
});

test('a save dialog, a small window of the browser and another program\'s window stay the one the job is in', async () => {
  for (const small of [
    { ...QUESTION, title: 'Save as', cls: '#32770' },
    { ...QUESTION, title: 'Sign in - Google Chrome' },
    { ...QUESTION, title: 'Player', process: 'player', pid: 5 },
    { ...QUESTION, title: 'Calculator', rect: [100, 80, 1200, 700] },
  ]) {
    const { side, looks, step } = rig(small, PAGE);
    await step();
    assert.equal(side.place?.title, small.title);
    assert.ok(!looks.includes(PAGE.hwnd), small.title);
  }
});
