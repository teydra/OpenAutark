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
  const waiting: Array<() => void> = []; // what arrives only when the driver yields (a report of the page)
  const driver = new SideDriver({
    browser: () => browser, pointer: () => undefined, person: () => ({ kind: 'person', id: 'owner', name: 'Lukas' }),
    now: () => clock.now, sleep: async (ms) => { clock.now += ms; for (const arrive of waiting.splice(0)) arrive(); },
  });
  driver.tab('web-1', contents as never);
  return { dbg: contents.debugger, driver, clock, waiting };
}

type Sent = { type: string; x: number; y: number; buttons: number };
/** Calls `after` once each mouse event was sent, with the events so far. */
function onMouse(dbg: ReturnType<typeof setup>['dbg'], after: (sent: Sent, all: Sent[]) => void): void {
  const all: Sent[] = [];
  const original = dbg.handlers['Input.dispatchMouseEvent'];
  dbg.handlers['Input.dispatchMouseEvent'] = (params: Sent) => { all.push(params); after(params, all); return original ? original(params) : {}; };
}
const heldMoves = (all: Sent[]) => all.filter((sent) => sent.type === 'mouseMoved' && sent.buttons === 1);
/** The person's own mouse move, far from both ends of the drag, as the page reports it. */
const personMove = { k: 'in', e: 'move', x: 900, y: 40 };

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

test('drag: a ref with x and y starts at that point inside the element; a point outside it presses nothing', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', x: 5, y: 6, toRef: 's24' }] });
  assert.equal(out.ok, true, out.error);
  const press = mouse(dbg).find((call) => call.params.type === 'mousePressed')!;
  assert.deepEqual([press.params.x, press.params.y], [105, 106], 'pressed 5,6 inside the card, not on its centre');
  dbg.calls = [];
  const outside = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', x: 500, y: 6, toRef: 's24' }] });
  assert.equal(outside.ok, false);
  assert.match(outside.error ?? '', /The point 500,6 is outside the element s20 \(80×32\)/);
  assert.equal(mouse(dbg).length, 0, 'nothing moved, nothing pressed');
});

test('drag: the person during the held drag – let go at once where the pointer is, one release, and say where', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (sent, all) => { if (sent.type === 'mouseMoved' && sent.buttons === 1 && heldMoves(all).length === 10) dbg.report(personMove); });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }, { action: 'click', ref: 's24' }] });
  assert.deepEqual([out.ok, out.done, out.personActive], [false, 0, true]);
  const events = mouse(dbg).map((call) => call.params as Sent);
  const release = events.findIndex((sent) => sent.type === 'mouseReleased');
  assert.equal(release, events.length - 1, 'nothing follows the release (the next step does not run)');
  assert.equal(heldMoves(events).length, 10, 'no further move after the report');
  const last = heldMoves(events).at(-1)!;
  assert.deepEqual([events[release]!.x, events[release]!.y], [last.x, last.y], 'let go where the pointer is');
  assert.notDeepEqual([events[release]!.x, events[release]!.y], [650, 430], 'not on the target');
  assert.equal(out.error, `The person used this tab during the drag, so it was let go early at ${Math.round(last.x)},${Math.round(last.y)} – something may have been dropped there. Take a snapshot first.`);
});

test('drag: the person right after the press, before the first held move – let go where it was pressed, and say it may have been a click', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (sent) => { if (sent.type === 'mousePressed') dbg.report(personMove); });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  assert.deepEqual([out.ok, out.personActive], [false, true], out.error);
  const events = mouse(dbg).map((call) => call.params as Sent);
  assert.equal(heldMoves(events).length, 0, 'no held move was sent');
  assert.deepEqual([events.at(-1)!.type, events.at(-1)!.x, events.at(-1)!.y], ['mouseReleased', 140, 116], 'let go on the press point');
  assert.equal(out.error, 'The person used this tab during the drag, so it was let go where it was pressed (140,116) – the page may have taken it as a click. Take a snapshot first.');
});

// The person's mouse wheel (the page reports it as 'scroll', trusted events only) is their input like a move: it stops the agent's pointer.
const personWheel = { k: 'in', e: 'scroll', x: 900, y: 40 };

test('drag: the person turns the wheel while the button is held – the pointer is not drawn on, let go where it is, once', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (sent, all) => { if (sent.type === 'mouseMoved' && sent.buttons === 1 && heldMoves(all).length === 10) dbg.report(personWheel); });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }, { action: 'click', ref: 's24' }] });
  assert.deepEqual([out.ok, out.done, out.personActive], [false, 0, true], out.error);
  const events = mouse(dbg).map((call) => call.params as Sent);
  assert.equal(heldMoves(events).length, 10, 'no move after the wheel report');
  assert.equal(events.filter((sent) => sent.type === 'mouseReleased').length, 1, 'one release');
  assert.equal(events.at(-1)!.type, 'mouseReleased', 'nothing follows the release, the next step does not run');
  const last = heldMoves(events).at(-1)!;
  assert.deepEqual([events.at(-1)!.x, events.at(-1)!.y], [last.x, last.y], 'let go where the pointer is, not on the target');
  assert.match(out.error ?? '', /The person used this tab during the drag, so it was let go early at/);
});

test('drag: the person turns the wheel on the way to the start – nothing is pressed, the pointer is not moved on to the start', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (_sent, all) => { if (all.length === 2) dbg.report(personWheel); });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  assert.deepEqual([out.ok, out.personActive], [false, true]);
  assert.match(out.error ?? '', /on the way to the drag start, so nothing was pressed/);
  assert.ok(mouse(dbg).every((call) => call.params.type === 'mouseMoved' && call.params.buttons === 0), 'only unpressed moves, no press, no release');
});

test('drag: the person is also seen when every move is late and the driver never has to wait', async () => {
  const { driver, dbg, clock, waiting } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (sent, all) => {
    if (sent.type !== 'mouseMoved' || sent.buttons !== 1) return;
    clock.now += 5000; // a slow page: from here on every move is overdue
    if (heldMoves(all).length === 3) waiting.push(() => dbg.report(personMove));
  });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  assert.deepEqual([out.ok, out.personActive], [false, true], out.error);
  const events = mouse(dbg).map((call) => call.params as Sent);
  assert.ok(heldMoves(events).length <= 4, `at most the one move already on its way follows the report (${heldMoves(events).length} moves)`);
  assert.equal(events.at(-1)!.type, 'mouseReleased');
  assert.notDeepEqual([events.at(-1)!.x, events.at(-1)!.y], [650, 430]);
});

test('drag: the person on the way to the start – nothing is pressed', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (_sent, all) => { if (all.length === 2) dbg.report(personMove); });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  assert.deepEqual([out.ok, out.personActive], [false, true]);
  assert.match(out.error ?? '', /on the way to the drag start, so nothing was pressed/);
  assert.ok(mouse(dbg).every((call) => call.params.type === 'mouseMoved' && call.params.buttons === 0));
});

test('drag: the person during the last move – let go on the target and still say so', async () => {
  const { driver, dbg } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  // The last held move is the one that reaches the target.
  let told = false;
  onMouse(dbg, (sent) => { if (!told && sent.buttons === 1 && sent.type === 'mouseMoved' && sent.x === 650 && sent.y === 430) { told = true; dbg.report(personMove); } });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }], motion: 'glide' });
  assert.deepEqual([out.ok, out.personActive], [false, true], out.error);
  assert.match(out.error ?? '', /so it was let go at 650,430 – something may have been dropped there/);
  assert.equal(mouse(dbg).filter((call) => call.params.type === 'mouseReleased').length, 1);
});

test('drag: the driver’s own points, reported late by a slow page, are not the person', async () => {
  const { driver, dbg, clock } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  onMouse(dbg, (sent, all) => {
    if (sent.type !== 'mouseMoved' || sent.buttons !== 1) return;
    const moves = heldMoves(all);
    if (moves.length === 8) clock.now += 4000;
    // After the stall the page reports an earlier point of the way and of the held path.
    if (moves.length === 9) { dbg.report({ k: 'in', e: 'move', x: Math.round(moves[1]!.x), y: Math.round(moves[1]!.y) }); dbg.report({ k: 'in', e: 'move', x: Math.round(all[1]!.x), y: Math.round(all[1]!.y) }); }
  });
  const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  assert.equal(out.ok, true, out.error);
  assert.equal(driver.side('web-1')!.personActive(), false);
});

test('drag: broken off while held – the release is retried and the error says where it let go, or that it could not', async () => {
  for (const stuck of [false, true]) {
    const { driver, dbg } = setup();
    await driver.call({ action: 'snapshot', agent });
    dbg.calls = [];
    let releases = 0;
    onMouse(dbg, (sent) => { if (sent.type === 'mouseReleased' && (++releases === 1 || stuck)) throw new Error('Target closed'); });
    const out = await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
    assert.equal(out.ok, false);
    assert.equal(releases, 2, 'a failed release is tried once more');
    assert.match(out.error ?? '', stuck ? /letting go at 650,430 failed – the button may still be down/ : /broke off, so it was let go at 650,430 – something may have been dropped there/);
    assert.notEqual(out.personActive, true);
  }
});

test('drag: the dwell before the press differs from run to run', async () => {
  const dwells = new Set<number>();
  for (let run = 0; run < 12; run += 1) {
    const { driver, dbg } = setup();
    await driver.call({ action: 'snapshot', agent });
    dbg.calls = [];
    await driver.call({ action: 'act', agent, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
    const events = mouse(dbg);
    const press = events.findIndex((call) => call.params.type === 'mousePressed');
    dwells.add(events[press]!.at - events[press - 1]!.at);
  }
  assert.ok(dwells.size > 3, `12 drags between the same two elements dwelled ${[...dwells].join(', ')} ms`);
});

test('click: the same start and target take another way, dwell and hold every time', async () => {
  const ways = new Set<string>(), dwells = new Set<number>(), holds = new Set<number>();
  for (let run = 0; run < 20; run += 1) {
    const { driver, dbg } = setup();
    await driver.call({ action: 'snapshot', agent });
    dbg.calls = [];
    await driver.call({ action: 'act', agent, steps: [{ action: 'click', ref: 's24' }] });
    const events = mouse(dbg);
    const press = events.findIndex((call) => call.params.type === 'mousePressed');
    ways.add(JSON.stringify(events.slice(0, press).map((call) => [call.params.x, call.params.y])));
    dwells.add(events[press]!.at - events[press - 1]!.at);
    holds.add(events[press + 1]!.at - events[press]!.at);
  }
  assert.ok(ways.size >= 15, `20 clicks took ${ways.size} different ways`);
  assert.ok(dwells.size > 5 && holds.size > 5, `dwell ${dwells.size}, hold ${holds.size} different values`);
});

test('the call is checked: drag needs a place to let go, and the to-fields belong to drag only', () => {
  const base = { action: 'act', agent };
  assert.ok('call' in checkCall({ ...base, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] }));
  assert.ok('call' in checkCall({ ...base, steps: [{ action: 'drag', x: 1, y: 2, toX: 3, toY: 4 }] }));
  for (const steps of [[{ action: 'drag', ref: 's20' }], [{ action: 'drag', x: 1, y: 2 }], [{ action: 'drag', toRef: 's24' }], [{ action: 'click', ref: 's20', toRef: 's24' }], [{ action: 'drag', ref: 's20', toX: 3 }], [{ action: 'drag', ref: 's20', toRef: 's24', toX: 3, toY: 4 }]]) {
    assert.ok('error' in checkCall({ ...base, steps }), JSON.stringify(steps));
  }
  assert.ok('error' in checkCall({ ...base, pace: -1, steps: [{ action: 'click', ref: 's20' }] }), 'a pace is a positive number');
});
