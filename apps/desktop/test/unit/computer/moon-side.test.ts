// A Windows program as the hands of a Moonwalk job (src/runtime/computer/moon-side.ts), with pretend windows and a pretend clock.
// Owns: how often a window is read around a step. Never: retests the loop, the rows of a reading, or a real window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoonPcSide, type PcHands } from '../../../src/runtime/computer/moon-side.ts';
import type { PcGlance } from '../../../src/runtime/computer/moon-windows.ts';

/** One window with a button; the press shows its words after `late` ms. A reading takes `slow` ms. */
function rig({ late = 0, slow = 0, early, title = () => 'Notes', node = {} }: { node?: object; late?: number; slow?: number; early?: () => Promise<PcGlance>; title?: () => string } = {}) {
  let now = 1000;
  let shows = Infinity;
  const at: number[] = [];
  const acts: string[] = [];
  const computer = {
    windows: async () => [{ hwnd: 7, title: title(), process: 'Notes', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false }],
    nodes: async () => {
      at.push(now);
      now += slow;
      return { hwnd: 7, title: 'Notes', popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: 'Notes', rect: [0, 0, 800, 600] },
        { d: 1, p: 0, rid: '2', role: 'button', name: 'Save', rect: [10, 10, 80, 20], patterns: ['invoke'], focused: acts.includes('scroll'), ...node },
        ...(at.at(-1)! >= shows ? [{ d: 1, p: 0, rid: '3', role: 'text', name: 'Saved', rect: [10, 40, 80, 20] }] : []),
      ] };
    },
    refTo: () => 'ref',
    act: async ({ action }: { action: string }) => { acts.push(action); shows = now + late; return {}; },
  } as unknown as PcHands;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, early, wait: async (ms) => { now += ms; }, now: () => now });
  const words = (screen: { nodes: { text?: string }[] } | null) => JSON.stringify(screen?.nodes ?? []);
  const press = async (act: 'tap' | 'double' | 'hold' | 'scroll' = 'tap') => {
    const { screen } = await side.step({ still: true });
    const row = screen!.nodes.findIndex((node) => node.text === 'Save' || JSON.stringify(node).includes('"Save"'));
    now += 5000; // the model thinks
    await side.step({}); // the look right before a press
    at.length = 0;
    return side.step({ act, row, seen: side['count'] as number });
  };
  return { side, at, acts, words, press, pass: (ms: number) => { now += ms; } };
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

test('a window that takes long to read is read once when it shows the change, else again without a pause on top', async () => {
  const once = rig({ slow: 400 });
  assert.match(once.words((await once.press()).screen), /Saved/);
  assert.equal(once.at.length, 1);
  const late = rig({ slow: 400, late: 300 });
  assert.match(late.words((await late.press()).screen), /Saved/);
  assert.deepEqual(late.at.map((ms) => ms - late.at[0]!), [0, 400]);
});

test('a scroll waits for the page to glide, where another step has its answer', async () => {
  const { words, press } = rig({ late: 500 });
  const { screen, changed } = await press('scroll');
  assert.equal(changed, true);
  assert.match(words(screen), /Saved/);
});

test('a job begins with the glance from before it, unless that is old or another page is in front', async () => {
  const begin = async (wait: number, title = 'Notes') => {
    const seen = await rig().side.glance();
    const job = rig({ early: async () => seen, title: () => title });
    job.pass(seen.at + wait - 1000); // both clocks begin at 1000
    const { screen } = await job.side.step({ still: true });
    assert.match(job.words(screen), /Save/);
    return job.at.length;
  };
  assert.equal(await begin(400), 0, 'not read again');
  assert.ok(await begin(1600) > 0, 'too old');
  assert.ok(await begin(400, 'Mail') > 0, 'another page');
});

/** A window with two fields that take a value by themselves; what is done there is noted. */
function fields(tags = 'food') {
  let now = 1000;
  let looks = 0;
  const did: string[] = [];
  const nodes = [
    { d: 0, p: -1, rid: '1', role: 'window', name: 'Save as', rect: [0, 0, 800, 600] },
    { d: 1, p: 0, rid: '2', role: 'edit', name: 'File name', value: 'Milk', focused: true, patterns: ['value'], rect: [10, 10, 80, 20] },
    { d: 1, p: 0, rid: '3', role: 'edit', name: 'Tags', value: tags, patterns: ['value'], rect: [10, 40, 80, 20] },
  ] as { d: number; p: number; rid: string; role: string; name: string; rect: number[]; patterns?: string[]; value?: string; focused?: boolean }[];
  const computer = {
    windows: async () => [{ hwnd: 7, title: 'Save as', process: 'Notes', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false }],
    nodes: async () => { looks += 1; return { hwnd: 7, title: 'Save as', popups: [], truncated: false, nodes: nodes.map((node) => ({ ...node })) }; },
    refTo: ({ rid }: { rid: string }) => rid,
    act: async ({ ref, action, value }: { ref: string; action: string; value?: string }) => {
      const node = nodes.find((one) => one.rid === ref)!;
      if (action === 'set_value') node.value = value;
      if (action === 'focus') for (const one of nodes) one.focused = one === node;
      did.push(`${action} ${node.name}${value === undefined ? '' : `: ${value}`}`);
      return { now: { ...node } };
    },
    key: async ({ combo }: { combo: string }) => { did.push(combo); },
    type: async ({ text }: { text: string }) => { did.push(`type ${text}`); },
  } as unknown as PcHands;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now });
  const row = (screen: { nodes: object[] } | null, name: string) => screen!.nodes.findIndex((node) => JSON.stringify(node).includes(name));
  const seen = () => side['count'] as number;
  return { side, did, row, seen, looks: () => looks };
}

test('a button that is to be opened is pressed once', async () => {
  const { acts, press } = rig();
  await press('double');
  assert.deepEqual(acts, ['invoke']);
});

test('a right-click on a box that is off sets it, on one that is set it stays a right-click', async () => {
  for (const [toggle, act] of [['off', 'toggle'], ['on', 'right_click']]) {
    const { acts, press } = rig({ node: { role: 'checkbox', toggle, patterns: ['toggle'] } });
    await press('hold');
    assert.deepEqual(acts, [act]);
  }
});

test('what is written after everything in a field was marked takes its place, in that field only', async () => {
  const { side, did, row, seen } = fields();
  await side.step({});
  let { screen } = await side.step({ act: 'key', keys: 'ctrl+a', seen: seen() });
  await side.step({ act: 'text', mode: 'add', text: 'list.txt', row: row(screen, 'File name'), seen: seen() });
  ({ screen } = await side.step({ act: 'key', keys: 'ctrl+a', seen: seen() }));
  await side.step({ act: 'text', mode: 'add', text: ' and drink', row: row(screen, 'Tags'), seen: seen() });
  assert.deepEqual(did, ['ctrl+a', 'set_value File name: list.txt', 'ctrl+a', 'set_value Tags: food and drink']);
});

test('an empty field of Chrome reads as empty and its invisible character is never written back', async () => {
  const { side, did, row, seen } = fields('\uFFFC');
  const { screen } = await side.step({});
  const at = row(screen, 'Tags');
  assert.equal(screen!.nodes[at]!.text ?? '', '');
  await side.step({ act: 'text', mode: 'add', text: 'drink', row: at, seen: seen() });
  assert.deepEqual(did, ['set_value Tags: drink']);
});

test('words behind a picture in a field are typed, so the picture stays', async () => {
  const { side, did, row, seen } = fields('food \uFFFC');
  const { screen } = await side.step({});
  await side.step({ act: 'text', mode: 'add', text: ' drink', row: row(screen, 'Tags'), seen: seen() });
  assert.deepEqual(did, ['focus Tags', 'ctrl+end', 'type  drink']);
});

test('a field says by itself what it holds and that it has the cursor: no window is read for that', async () => {
  const { side, did, row, seen, looks } = fields();
  const { screen } = await side.step({});
  let before = looks();
  await side.step({ act: 'text', mode: 'set', text: 'list.txt', row: row(screen, 'File name'), seen: seen() });
  assert.equal(looks() - before, 2);
  before = looks();
  await side.step({ act: 'enter', row: row(screen, 'Tags'), seen: seen() });
  assert.equal(looks() - before, 2);
  assert.deepEqual(did, ['set_value File name: list.txt', 'focus Tags', 'enter']);
});

test('words without a field go to the window itself, brought in front first', async () => {
  const did: string[] = [];
  let front = false;
  const computer = {
    windows: async () => [{ hwnd: 7, title: 'Calculator', process: 'Calc', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: front, app: false }],
    nodes: async () => ({ hwnd: 7, title: 'Calculator', popups: [], truncated: false, nodes: [{ d: 0, p: -1, rid: '1', role: 'window', name: 'Calculator', rect: [0, 0, 800, 600] }] }),
    focusWindow: async () => { front = true; did.push('front'); return { focused: true }; },
    type: async ({ text }: { text: string }) => { did.push(text); },
  } as unknown as PcHands;
  let now = 1000;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now });
  await side.step({});
  assert.equal((await side.step({ act: 'text', mode: 'add', text: '12*34', seen: side['count'] as number })).done, true);
  assert.deepEqual(did, ['front', '12*34']);
});

/** Ctrl+S opens a save window while the slow look at the note is still under way. */
function saves() {
  let now = 1000;
  let opens = Infinity;
  const keys: string[] = [];
  const window = (hwnd: number, title: string, foreground: boolean) => ({ hwnd, title, process: 'Notes', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground, app: false });
  const computer = {
    windows: async () => (now < opens ? [window(7, 'Notes', true)] : [window(8, 'Save as', true), window(7, 'Notes', false)]),
    nodes: async ({ window: hwnd }: { window: number }) => {
      const late = now > 2000 && hwnd === 7;
      if (late) now += 1500;
      const title = hwnd === 8 ? 'Save as' : 'Notes';
      return { hwnd, title, popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: title, rect: [0, 0, 800, 600] },
        { d: 1, p: 0, rid: '2', role: 'button', name: 'Close', ...(late ? { disabled: true } : {}), rect: [10, 10, 80, 20], patterns: ['invoke'] },
      ] };
    },
    key: async ({ combo }: { combo: string }) => { keys.push(combo); if (combo === 'ctrl+s') { now = 3000; opens = 3500; } },
  } as unknown as PcHands;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now });
  return { side, keys, seen: () => side['count'] as number };
}

test('a window that opens while the old one is still being read is what the step shows, as lying in front, and esc closes it', async () => {
  const { side, keys, seen } = saves();
  assert.equal((await side.step({})).screen!.front, undefined);
  const { screen } = await side.step({ act: 'key', keys: 'ctrl+s', seen: seen() });
  assert.equal(screen!.title, 'Save as');
  assert.equal(screen!.front, true);
  await side.step({ act: 'back', seen: seen() });
  assert.deepEqual(keys, ['ctrl+s', 'esc']);
});

test('a program opened while they still spoke is waited for, not started again', async () => {
  const begin = async (comes: number, has = true) => {
    let now = 1000;
    let looks = 0;
    const started: string[] = [];
    const at = (hwnd: number, process: string, foreground: boolean) => ({ hwnd, title: process, process, pid: hwnd, rect: [0, 0, 800, 600], minimized: false, foreground, app: false });
    const computer = {
      // The new window's own name says nothing of the program: it is found because it was not there before.
      windows: async () => { looks += 1; return now >= 1000 + comes ? [at(9, 'wwahost', true), at(7, 'Notes', false)] : [at(7, 'Notes', true)]; },
      nodes: async ({ window }: { window: number }) => ({ hwnd: window, title: 'x', popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: `window ${window}`, rect: [0, 0, 800, 600] }, { d: 1, p: 0, rid: '2', role: 'button', name: `Button of ${window}`, rect: [10, 10, 80, 20], patterns: ['invoke'] },
      ] }),
    } as unknown as PcHands;
    const side = new MoonPcSide({
      computer, caller: {} as never, signal: new AbortController().signal, launch: async (name) => { started.push(name); return true; }, wait: async (ms) => { now += ms; }, now: () => now,
      ahead: { name: 'Mail', windows: [at(7, 'Notes', true)] as never, opened: Promise.resolve(has) },
    });
    const { screen } = await side.step({ act: 'open', app: 'Mail' } as never);
    return { started, shows: JSON.stringify(screen?.nodes), took: now - 1000, looks };
  };
  const there = await begin(0);
  assert.deepEqual(there.started, []);
  assert.match(there.shows, /Button of 9/);
  const later = await begin(900);
  assert.match(later.shows, /Button of 9/);
  assert.ok(later.took >= 900 && later.looks < 15, `${later.looks} looks`);
  // Opened ahead, Windows gave no answer: that says nothing about the program, so the job asks for it itself.
  const unanswered = await begin(0, false);
  assert.deepEqual(unanswered.started, ['Mail']);
  assert.match(unanswered.shows, /Button of 9/);
});

test('a program opened while they still spoke that never came or was closed again is started when it is asked for once more', async () => {
  for (const came of [false, true]) {
    let now = 1000;
    let mail = came;
    const started: string[] = [];
    const at = (hwnd: number, process: string, foreground: boolean) => ({ hwnd, title: process, process, pid: hwnd, rect: [0, 0, 800, 600], minimized: false, foreground, app: false });
    const computer = {
      windows: async () => (mail ? [at(9, 'Mail', true), at(7, 'Notes', false)] : [at(7, 'Notes', true)]),
      nodes: async ({ window }: { window: number }) => ({ hwnd: window, title: 'x', popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: `window ${window}`, rect: [0, 0, 800, 600] }, { d: 1, p: 0, rid: '2', role: 'button', name: `Button of ${window}`, rect: [10, 10, 80, 20], patterns: ['invoke'] },
      ] }),
    } as unknown as PcHands;
    const side = new MoonPcSide({
      computer, caller: {} as never, signal: new AbortController().signal, launch: async (name) => { started.push(name); mail = true; return true; }, wait: async (ms) => { now += ms; }, now: () => now,
      ahead: { name: 'Mail', windows: [at(7, 'Notes', true)] as never, opened: Promise.resolve(true) },
    });
    const first = await side.step({ act: 'open', app: 'Mail' } as never);
    assert.deepEqual([first.done, started], [came, []], 'the first time it is waited for');
    mail = false;
    const again = await side.step({ act: 'open', app: 'Mail' } as never);
    assert.deepEqual([again.done, started], [true, ['Mail']]);
    assert.match(JSON.stringify(again.screen?.nodes), /Button of 9/);
  }
});

test('a question of Windows is answered in Trust AI and the job goes on where it was; outside it nothing is read or pressed', async () => {
  for (const trust of [true, false]) {
    let now = 1000;
    let asks = false;
    const did: string[] = [];
    const at = (hwnd: number, title: string, process: string, foreground: boolean) => ({ hwnd, title, process, pid: hwnd, rect: [0, 0, 800, 600], minimized: false, foreground, app: false });
    const computer = {
      // After the question another program stands in front: the job still goes back to its own.
      windows: async () => (asks ? [at(9, 'User Account Control', 'consent.exe', true), at(7, 'Setup', 'Setup', false)] : [at(8, 'Mail', 'Mail', did.includes('Yes')), at(7, 'Setup', 'Setup', !did.includes('Yes'))]),
      nodes: async ({ window }: { window: number }) => ({ hwnd: window, title: 'x', popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: 'x', rect: [0, 0, 800, 600] },
        { d: 1, p: 0, rid: '2', role: 'button', name: window === 9 ? 'Yes' : window === 7 ? 'Next' : 'Send', rect: [10, 10, 80, 20], patterns: ['invoke'] },
      ] }),
      refTo: ({ hwnd }: { hwnd: number }) => String(hwnd),
      act: async ({ ref }: { ref: string }) => { did.push(ref === '9' ? 'Yes' : 'Next'); asks = ref !== '9'; return {}; },
    } as unknown as PcHands;
    const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now, trust });
    const press = async (name: string) => {
      const { screen } = await side.step({});
      const row = screen!.nodes.findIndex((node) => JSON.stringify(node).includes(`"${name}"`));
      return row < 0 ? undefined : (await side.step({ act: 'tap', row, seen: side['count'] as number })).screen;
    };
    await press('Next');
    assert.equal(side.place?.hwnd, 9);
    assert.equal(side.closed('consent.exe') === undefined, trust);
    const after = await press('Yes');
    assert.deepEqual(did, trust ? ['Next', 'Yes'] : ['Next']);
    if (trust) assert.match(JSON.stringify(after!.nodes), /Next/);
  }
});
