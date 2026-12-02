// The side browser's drag (owner 21.11.2026): the mouse travels to the start unpressed, presses, moves along the held path
// at its times with the left button's bit set, and lets go on the target; the button is let go on every way out, a call
// without a motion style moves the human way and takes a different way every run, and the pace setting reaches it.
// Owns: these checks. Never: the planner (hold-human tests), a real page or CDP (checked in the installed candidate).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { checkCall } from '../../../src/main/side-driver/validate.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';

const agent = { id: 'ag_ada', name: 'Ada' };
// two elements with their own boxes: the card (ref s20, backend 20) and the drop area (ref s24, backend 24)
const quads = { 20: [100, 100, 180, 100, 180, 132, 100, 132], 24: [600, 400, 700, 400, 700, 460, 600, 460] };

function setup() {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  pageHandlers(contents.debugger, { tree: checkoutTree(), quads });
  const browser = fakeBrowser({ 'web-1': contents });
  const driver = new SideDriver({
    browser: () => browser, pointer: () => undefined, person: () => ({ kind: 'person', id: 'owner', name: 'Lukas' }),
    now: () => clock.now, sleep: async (ms) => { clock.now += ms; },
  });
  driver.tab('web-1', contents as never);
  return { dbg: contents.debugger, driver, clock };
}

const mouse = (dbg: ReturnType<typeof setup>['dbg']) => dbg.named('Input.dispatchMouseEvent');

test('drag: unpressed to the start, press, held moves with the button down, release on the target', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  assert.deepEqual([out.ok, out.done], [true, 1], out.error);
  const events = mouse(dbg);
  const press = events.findIndex((call) => call.params.type === 'mousePressed');
  const release = events.findIndex((call) => call.params.type === 'mouseReleased');
  assert.ok(press > 3 && release === events.length - 1, 'the way there first, the release last');
  assert.ok(events.slice(0, press).every((call) => call.params.buttons === 0), 'travelling to the start holds nothing');
  assert.ok(events.slice(press + 1, release).length > 5 && events.slice(press + 1, release).every((call) => call.params.type === 'mouseMoved' && call.params.buttons === 1), 'the held path is moves with the left bit set');
  assert.deepEqual([events[press]!.params.x, events[press]!.params.y], [140, 116], 'pressed on the card’s centre');
  assert.deepEqual([events[release]!.params.x, events[release]!.params.y], [650, 430], 'let go on the drop area’s centre');
  const held = events.slice(press, release + 1).map((call) => call.at);
  assert.ok(held.every((at, i) => i === 0 || at >= held[i - 1]!), 'the moves run at their times');
  assert.ok(held.at(-1)! - held[0]! > 600, `a hand drag of ~600 px takes a while (${held.at(-1)! - held[0]!} ms)`);
});

test('drag: a point works for either end; a start outside the page is refused before anything is pressed', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  const ok = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', x: 50, y: 60, toX: 300, toY: 200 }] });
  assert.equal(ok.ok, true, ok.error);
  const last = mouse(dbg).at(-1)!;
  assert.deepEqual([last.params.type, last.params.x, last.params.y], ['mouseReleased', 300, 200]);
  dbg.calls = [];
  const bad = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', x: 50, y: 60, toX: 5000, toY: 200 }] });
  assert.equal(bad.ok, false);
  assert.ok(!mouse(dbg).some((call) => call.params.type === 'mousePressed'), 'nothing was pressed');
});

test('drag: a failing move halfway still ends with the release, one release for the one press', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  const original = dbg.handlers['Input.dispatchMouseEvent'];
  let moves = 0;
  dbg.handlers['Input.dispatchMouseEvent'] = (params: { type?: string }) => {
    if (params.type === 'mouseMoved' && (dbg.calls.filter((call) => call.method === 'Input.dispatchMouseEvent' && call.params.buttons === 1).length > 3)) { moves += 1; if (moves === 1) throw new Error('the page is gone'); }
    return original ? original(params) : {};
  };
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  const events = mouse(dbg);
  assert.equal(events.at(-1)!.params.type, 'mouseReleased', `ended with a release (${out.ok ? 'ok' : out.error})`);
  assert.equal(events.filter((call) => call.params.type === 'mousePressed').length, events.filter((call) => call.params.type === 'mouseReleased').length, 'one release for the one press');
});

test('drag takes a different way every run and follows the pace; without a motion style it moves the human way', async () => {
  const held = async (pace: number) => {
    const { driver, dbg } = setup();
    await driver.call({ action: 'snapshot', agent });
    dbg.calls = [];
    const out = await driver.call({ action: 'act', agent, pace, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
    assert.equal(out.ok, true, out.error);
    const events = mouse(dbg);
    const press = events.findIndex((call) => call.params.type === 'mousePressed');
    return { way: JSON.stringify(events.slice(press).map((call) => [call.params.x, call.params.y])), ms: events.at(-1)!.at - events[press]!.at };
  };
  // Every way is drawn by chance from the recorded strokes, so some of twenty repeat one, and only mean times compare.
  const normal: { way: string; ms: number }[] = [], fast: typeof normal = [];
  for (let i = 0; i < 20; i += 1) { normal.push(await held(1)); fast.push(await held(0.5)); }
  const ways = new Set(normal.map((run) => run.way)).size;
  assert.ok(ways >= 8, `20 runs from the same start to the same target took ${ways} different held paths`);
  const mean = (runs: typeof normal) => Math.round(runs.reduce((sum, run) => sum + run.ms, 0) / runs.length);
  assert.ok(mean(fast) < mean(normal) * 0.8, `pace 0.5 is faster (${mean(fast)} ms against ${mean(normal)} ms)`);
});

test('the call is checked: drag needs a place to let go, and the to-fields belong to drag only', () => {
  const base = { action: 'act', agent };
  assert.ok('call' in checkCall({ ...base, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] }));
  assert.ok('call' in checkCall({ ...base, steps: [{ action: 'drag', x: 1, y: 2, toX: 3, toY: 4 }] }));
  for (const steps of [[{ action: 'drag', ref: 's20' }], [{ action: 'drag', x: 1, y: 2 }], [{ action: 'drag', toRef: 's24' }], [{ action: 'click', ref: 's20', toRef: 's24' }], [{ action: 'drag', ref: 's20', toX: 3 }]]) {
    assert.ok('error' in checkCall({ ...base, steps }), JSON.stringify(steps));
  }
  assert.ok('error' in checkCall({ ...base, pace: -1, steps: [{ action: 'click', ref: 's20' }] }), 'a pace is a positive number');
});
