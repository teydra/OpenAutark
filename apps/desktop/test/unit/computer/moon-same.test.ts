// A page of many buttons of one name, like the steps of a drum machine: a press renames the one pressed, and the numbers
// the worker holds for the others have to go on meaning the same buttons (src/runtime/phone/moon-same.ts).
// Owns: whole answers of several presses through the reader and the numbers, on a pretend window and a pretend phone.
// Never: retests the words that tell twins apart (moon-screen.test.ts), or a real window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoonPcSide, type PcHands } from '../../../src/runtime/computer/moon-side.ts';
import { MoonPhone, type MoonPhoneStep } from '../../../src/runtime/phone/moon-run.ts';
import type { MoonAnswer, MoonView } from '../../../src/shared/model/moon-call.ts';

interface Thing { rid: string; role: 'button' | 'text'; name: string; at: [number, number] }
const flipped = (name: string): string => name.replace(/^(enable|disable) /, (_all, was: string) => (was === 'enable ' || was === 'enable' ? 'disable ' : 'enable '));

/** Rows of step buttons, each behind its own label; `press` is what the page does with a press. */
function steps(labels: string[], beats: number): Thing[] {
  return labels.flatMap((label, r): Thing[] => [
    ...(label ? [{ rid: `l${r}`, role: 'button', name: label, at: [0, r] } as Thing] : []),
    ...Array.from({ length: beats }, (_x, b): Thing => ({ rid: `${r}.${b + 1}`, role: 'button', name: `enable beat ${b + 1}`, at: [b + 1, r] })),
  ]);
}

/** The page in a window of Chrome, worked by element. */
function onPc(things: Thing[], press: (thing: Thing) => void) {
  let now = 1000;
  const did: string[] = [];
  const computer = {
    windows: async () => [{ hwnd: 7, title: 'Drums', process: 'chrome', pid: 7, rect: [0, 0, 1900, 900], minimized: false, foreground: true, app: false }],
    nodes: async () => ({ hwnd: 7, title: 'Drums', popups: [], truncated: false, nodes: [
      { d: 0, p: -1, rid: 'w', role: 'window', name: 'Drums', rect: [0, 0, 1900, 900] },
      ...things.map(({ rid, role, name, at: [x, y] }) => ({ d: 1, p: 0, rid, role, name, rect: [x * 100, y * 100, 90, 90], ...(role === 'button' ? { patterns: ['invoke'] } : {}) })),
    ] }),
    refTo: ({ rid }: { rid: string }) => rid,
    act: async ({ ref }: { ref: string }) => { did.push(ref); press(things.find(({ rid }) => rid === ref)!); return {}; },
  } as unknown as PcHands;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms) => { now += ms; }, now: () => now });
  return { did, phone: new MoonPhone({ pc: true, step: (step) => side.step(step) }) };
}

/** The same page in an app: a phone names no elements, its rows are only in an order. */
function onPhone(things: Thing[], press: (thing: Thing) => void) {
  const did: string[] = [];
  let id = 0;
  const screen = () => ({
    id: id += 1, pkg: 'com.drums', title: 'Drums', window: 7, width: 1900, height: 900,
    nodes: [{ index: 0, depth: 0, parent: -1, cls: 'FrameLayout', bounds: [0, 0, 1900, 900] },
      // The words stand in a text inside the button, as many apps draw them.
      ...things.flatMap(({ role, name, at: [x, y] }, k) => {
        const bounds = [x * 100, y * 100, x * 100 + 90, y * 100 + 90];
        return [{ depth: 1, parent: 0, cls: 'View', bounds, ...(role === 'button' ? { clickable: true } : {}) }, { depth: 2, parent: k * 2 + 1, cls: 'TextView', text: name, bounds }];
      })],
  });
  return { did, phone: new MoonPhone({ step: async ({ act, row }: MoonPhoneStep) => {
    if (act !== 'tap') return { done: true, changed: false, screen: screen() };
    const thing = things[(row! - 1) / 2]!;
    did.push(thing.rid);
    press(thing);
    return { done: true, changed: true, screen: screen() };
  } }) };
}

/** One answer of the worker: every press with the number from the one look it had, with a new look after each, as the loop does it. */
async function answer(phone: MoonPhone, first: MoonView, ns: number[]): Promise<(string | undefined)[]> {
  let view = first;
  const whys: (string | undefined)[] = [];
  for (const n of ns) {
    whys.push(((await phone.run({ op: 'do', step: { do: 'press', n }, seen: view.id } as never)) as { why?: string }).why);
    await phone.run({ op: 'settle' } as never);
    view = await look(phone);
  }
  return whys;
}
const look = async (phone: MoonPhone): Promise<MoonView> => ((await phone.run({ op: 'look' } as never)) as MoonAnswer & { view: MoonView }).view;
const flip = (thing: Thing): void => { thing.name = flipped(thing.name); };
/** The number of the k-th button with this name. */
const nth = (view: MoonView, name: string, k: number): number => view.things.filter((thing) => thing.name === name)[k]!.n;

for (const [where, on] of [['a window', onPc], ['a phone', onPhone]] as const) {
  test(`several buttons of a grid are pressed from one look, each in its own row: ${where}`, async () => {
    const { phone, did } = on(steps(['Play Kick', 'Play Snare', 'Play Hat'], 8), flip);
    const view = await look(phone);
    const at = (row: number, beat: number): number => nth(view, `enable beat ${beat}`, row);
    const whys = await answer(phone, view, [at(0, 1), at(0, 4), at(0, 7), at(1, 3), at(1, 7), at(2, 1), at(2, 3), at(2, 5), at(2, 7)]);
    assert.deepEqual(whys.filter(Boolean), []);
    assert.deepEqual(did, ['0.1', '0.4', '0.7', '1.3', '1.7', '2.1', '2.3', '2.5', '2.7']);
  });

  test(`where nothing but the order tells the rows apart, no number moves on to another button: ${where}`, async () => {
    const { phone, did } = on(steps(['', '', ''], 1), flip);
    const view = await look(phone);
    const ns = [0, 1, 2].map((k) => nth(view, 'enable beat 1', k));
    assert.deepEqual(await answer(phone, view, ns), [undefined, undefined, undefined]);
    assert.deepEqual(did, ['0.1', '1.1', '2.1']);
  });

  test(`a button that was renamed is not pressed by the number of its old name: ${where}`, async () => {
    const { phone, did } = on(steps(['Play Kick', 'Play Snare'], 4), flip);
    const view = await look(phone);
    const n = nth(view, 'enable beat 2', 1);
    const whys = await answer(phone, view, [n, n]);
    assert.match(whys[1] ?? '', /is not on this page/);
    assert.deepEqual(did, ['1.2']);
  });

  test(`a list that puts other lines into the same places keeps no number, whatever was pressed: ${where}`, async () => {
    const line = (r: number, name: string): Thing[] => [{ rid: `t${r}`, role: 'text', name, at: [0, r] }, { rid: `a${r}`, role: 'button', name: 'Add', at: [1, r] }];
    const things: Thing[] = [{ rid: 'f', role: 'button', name: 'Only hot', at: [3, 8] }, ...line(0, 'Tea'), ...line(1, 'Coffee'), ...line(2, 'Milk')];
    const { phone, did } = on(things, ({ rid }) => {
      if (rid !== 'f') return;
      for (const [id, name] of [['f', 'All'], ['t0', 'Coffee'], ['t1', 'Soup'], ['t2', 'Cocoa']]) things.find((thing) => thing.rid === id)!.name = name!;
    });
    const view = await look(phone);
    const whys = await answer(phone, view, [nth(view, 'Only hot', 0), nth(view, 'Add', 0)]);
    assert.match(whys[1] ?? '', /is not on this page/);
    assert.deepEqual(did, ['f']);
  });
}
