// The page script's queue of the person's input (page-script.ts: inputQueueScript, the very code the injected script holds).
// Why: the driver's held drag sends a mouse move about every 16 ms; Chromium reports each as a trusted mousemove, and the queue
// (one waiting report, flushed at most every 100 ms) let that move replace the person's waiting wheel, click or key – so the wheel
// never reached main and could not stop the drag (Felix' review of 52aead7b, S1: 0–1 of 4 wheel events arrived).
// Here the real queue code runs in a fake scope (virtual clock, own timers, send collects what would reach the binding);
// the numbers are made up. Owns: these checks. Never: a real page, Chromium, or the binding itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputQueueScript, pageScript } from '../../../src/main/side-driver/page-script.ts';

type Report = { k: string; e: string; x?: number; y?: number; key?: string; at: number };
type Event = { at: number; p: { e: string; x?: number; y?: number; key?: string }; now?: boolean };

/** Runs the queue in a fake scope with a virtual clock (1 ms steps); returns what was sent, with the time it was sent at. */
function run(events: Event[], until: number): Report[] {
  let t = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let nextId = 1;
  const sent: Report[] = [];
  const scope = {
    send: (data: Omit<Report, 'at'>) => sent.push({ ...data, at: t }),
    top: true,
    target: () => undefined,
    Date: { now: () => 100_000 + t },
    setTimeout: (fn: () => void, ms: number) => { const id = nextId++; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
  };
  const make = new Function('send', 'top', 'target', 'Date', 'setTimeout', 'clearTimeout', `${inputQueueScript()}\nreturn queue;`);
  const queue = make(scope.send, scope.top, scope.target, scope.Date, scope.setTimeout, scope.clearTimeout) as (p: Event['p'], now?: boolean) => void;
  for (; t <= until; t++) {
    for (const [id, timer] of [...timers]) if (timer.at <= t) { timers.delete(id); timer.fn(); }
    for (const event of events) if (event.at === t) queue(event.p, event.now);
  }
  return sent;
}

/** The driver's held drag: a move to a new point every 16 ms. */
const driverMoves = (from: number, to: number): Event[] => {
  const out: Event[] = [];
  for (let at = from, i = 1; at <= to; at += 16, i++) out.push({ at, p: { e: 'move', x: 100 + i * 5, y: 100 } });
  return out;
};
const wheel = (at: number): Event => ({ at, p: { e: 'scroll', x: 900, y: 40 } });

test('the person’s wheel is reported although the driver’s moves arrive every 16 ms', (t) => {
  const sent = run([...driverMoves(0, 450), wheel(55), wheel(140), wheel(230), wheel(333)], 700);
  const wheels = sent.filter((r) => r.e === 'scroll');
  t.diagnostic(`${wheels.length} of 4 wheel events reached the binding`);
  // the 100 ms window holds one report: with 4 wheel events 90–100 ms apart at least 3 arrive (the old queue let 0–1 through)
  assert.ok(wheels.length >= 3, `${wheels.length} of 4 wheel events reached the binding`);
  assert.ok(wheels.every((r) => r.x === 900 && r.y === 40), 'a wheel report keeps the person’s own point');
});

test('a click and a key wait their turn and are not replaced by the driver’s next move', () => {
  const sent = run([
    { at: 10, p: { e: 'move', x: 1, y: 1 } }, // flushes at once (nothing sent before)
    { at: 20, p: { e: 'type', key: 'Enter' } }, // waits for the 100 ms window
    { at: 30, p: { e: 'move', x: 2, y: 2 } }, // must not wipe the key out
  ], 300);
  assert.deepEqual(sent.map((r) => r.e), ['move', 'type']);
  assert.equal(sent[1]!.key, 'Enter');
});

test('a move still replaces a move, and a wheel replaces a wheel (one report per window)', () => {
  const moves = run([{ at: 0, p: { e: 'move', x: 1, y: 1 } }, { at: 10, p: { e: 'move', x: 2, y: 2 } }, { at: 20, p: { e: 'move', x: 3, y: 3 } }], 300);
  assert.deepEqual(moves.map((r) => [r.e, r.x]), [['move', 1], ['move', 3]]);
  const wheels = run([{ at: 0, p: { e: 'move', x: 1, y: 1 } }, wheel(10), { at: 20, p: { e: 'scroll', x: 5, y: 5 } }], 300);
  assert.deepEqual(wheels.map((r) => [r.e, r.x]), [['move', 1], ['scroll', 5]]);
});

test('a click goes out at once and ends the wait; a move after it is reported again', () => {
  const sent = run([{ at: 0, p: { e: 'move', x: 1, y: 1 } }, { at: 5, p: { e: 'click', x: 7, y: 7 }, now: true }, { at: 8, p: { e: 'move', x: 9, y: 9 } }], 300);
  assert.deepEqual(sent.map((r) => [r.e, r.at]), [['move', 0], ['click', 5], ['move', 105]]);
});

test('the injected page script holds exactly this queue code', () => {
  assert.ok(pageScript('__wf_binding').includes(inputQueueScript()));
});
