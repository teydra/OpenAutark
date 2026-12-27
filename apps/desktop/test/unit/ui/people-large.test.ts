// When the camera goes out in 720p (ui/chat/call/people-large.ts): the rule against lines as the meetings of 26 Dec 2026 showed them, and the looking.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINE_HOLDS, LINE_TRY, LOW_LOOKS, LargePicture, PAUSE_LOOKS, TRY_LOOKS, lineOf } from '../../../src/ui/chat/call/people-large.ts';

const M = 1_000_000;
/** Which of `looks` looks sent it large, on a line that shows `small` or `large` with that picture on it. */
function sent(rule: LargePicture, looks: number, small: number | undefined, large: number | undefined): boolean[] {
  const out: boolean[] = [];
  for (let at = 0, on = false; at < looks; at++) out.push(on = rule.look(on ? large : small));
  return out;
}
const count = (looks: boolean[]) => looks.filter(Boolean).length;
/** How long each stay in the small picture was between two tries. */
const gaps = (looks: boolean[]) => looks.map((on) => (on ? '1' : '0')).join('').split(/1+/).slice(1, -1).map((gap) => gap.length);

test('a good line: large from the first look on, and it stays', () => {
  assert.equal(count(sent(new LargePicture(), 600, 1.36 * M, 3.4 * M)), 600);
});

test('a line of 1 Mbit/s or less is never tried: its sound stays as it is with the small picture', () => {
  assert.equal(count(sent(new LargePicture(), 3_600, 1.16 * M, 1.1 * M)), 0);
  assert.equal(count(sent(new LargePicture(), 3_600, 0.3 * M, 0.3 * M)), 0);
});

test('a line in between shows no room for it: back after a short try, and the next one waits twice as long, up to the last pause', () => {
  const looks = sent(new LargePicture(), 3_600, 1.4 * M, 1.6 * M);
  assert.equal(looks.indexOf(false), TRY_LOOKS);
  assert.deepEqual(gaps(looks).slice(0, 6), [30, 60, 120, 240, 300, 300]);
  assert.ok(count(looks) <= 150, `${count(looks)} s of an hour`);
});

test('a try that makes the estimate fall ends at the next look', () => {
  const rule = new LargePicture();
  assert.equal(rule.look(1.4 * M), true);
  assert.equal(rule.look(1.2 * M), false);
});

test('a line that loses packets may take some seconds to show that it carries it', () => {
  const rule = new LargePicture();
  const line = [1.3, 1.4, 1.5, 1.7, 1.9, 2.3, 3, 4];
  assert.deepEqual(line.map((one) => rule.look(one * M)), line.map(() => true));
});

test('a line that held may dip for a moment; when it stays low, the small picture is back', () => {
  const rule = new LargePicture();
  sent(rule, 20, 1.4 * M, 3 * M);
  for (let look = 1; look < LOW_LOOKS; look++) assert.equal(rule.look(1 * M), true);
  assert.equal(rule.look(3 * M), true, 'it came back');
  for (let look = 1; look < LOW_LOOKS; look++) assert.equal(rule.look(1 * M), true);
  assert.equal(rule.look(1 * M), false);
});

test('a picture that stayed for long makes the pauses short again', () => {
  const rule = new LargePicture();
  sent(rule, 1_000, 1.4 * M, 1.6 * M); // the pauses are long by now
  while (!rule.look(1.4 * M)); // the next try, on a line that got better
  for (let look = 0; look < PAUSE_LOOKS.last; look++) assert.equal(rule.look(3 * M), true);
  for (let look = 1; look < LOW_LOOKS; look++) rule.look(1 * M);
  assert.equal(rule.look(1 * M), false);
  assert.equal(sent(rule, 100, 1.4 * M, 3 * M).indexOf(true), PAUSE_LOOKS.first - 1);
});

test('a browser that gives no estimate stays small; one that stops giving it goes back', () => {
  assert.equal(count(sent(new LargePicture(), 100, undefined, undefined)), 0);
  const rule = new LargePicture();
  assert.equal(rule.look(LINE_TRY), true);
  assert.equal(rule.look(undefined), false);
});

test('lineOf reads the way in use, and nothing from one that is not', async () => {
  const pair = { type: 'candidate-pair', nominated: true, state: 'succeeded', availableOutgoingBitrate: 3 * M };
  const peer = (...all: object[]) => ({ getStats: async () => all });
  assert.equal(await lineOf(peer({ type: 'outbound-rtp' }, pair, { ...pair, availableOutgoingBitrate: undefined })), 3 * M);
  assert.equal(await lineOf(peer({ ...pair, nominated: false }, { ...pair, state: 'waiting' })), undefined);
  assert.equal(await lineOf({}), undefined);
  assert.equal(await lineOf({ getStats: () => Promise.reject(new Error('closed')) }), undefined);
});

test('watch: one loop however often it is asked; it ends with `may`, and what ended it is no failed try', async () => {
  const rule = new LargePicture();
  let may = true;
  let stats = 0;
  const next: Array<() => void> = [];
  const sizes: boolean[] = [];
  const pc = { getStats: async () => { stats++; return [{ type: 'candidate-pair', nominated: true, state: 'succeeded', availableOutgoingBitrate: LINE_HOLDS }]; } };
  const watch = () => rule.watch(pc, () => may, () => new Promise<void>((resolve) => { next.push(resolve); }), (on) => { sizes.push(on); });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const first = watch();
  void watch();
  await settle();
  assert.deepEqual([stats, sizes], [1, [true]]);
  next.shift()!();
  await settle();
  assert.deepEqual([stats, sizes], [2, [true, true]]);
  may = false;
  next.shift()!();
  await first;
  assert.deepEqual([stats, sizes, next.length], [2, [true, true], 0], 'nobody looks any more');
  may = true;
  void watch();
  await settle();
  assert.deepEqual(sizes, [true, true, true], 'large again at once, no pause');
});
