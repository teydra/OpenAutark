// When this PC last pressed on a phone over ADB (runtime/phone/adb-touch.ts): from the start of the press until the phone would no
// longer count it as just now, also when it failed; what only looks leaves no trace.
// Owns: these assertions only, in this order: the moment is one for the whole process. Never: a real adb or phone.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { adbTouch, adbTouchedJustNow, NEAR_MS } from '../../../src/runtime/phone/adb-touch.ts';
import { fakeAdb, out } from './fakes.ts';

const SERIAL = '192.168.1.20:37099';
/** Asked for the time when a press that has ended is long enough ago: true only while one runs. */
const runs = (): boolean => adbTouchedJustNow(performance.now() + NEAR_MS);

test('a tap or a key of this PC counts while it runs and for a moment after it; looking at the phone does not', async () => {
  const during: boolean[] = [];
  const { phone } = fakeAdb([
    (args) => (args.includes('wm') ? out('Physical size: 1080x2400') : undefined),
    (args) => { if (args.includes('input')) during.push(runs()); return undefined; },
  ]);
  await phone.devices();
  assert.equal(adbTouchedJustNow(), false, 'nothing pressed yet');
  await phone.tap(SERIAL, 540, 10);
  assert.deepEqual([during, adbTouchedJustNow(), runs()], [[true], true, false], 'the tap');
  await phone.key(SERIAL, 'back');
  assert.deepEqual([during, adbTouchedJustNow(), runs()], [[true, true], true, false], 'the key');
});

test('a press that fails counts too, and of two at once the longer one', async () => {
  await assert.rejects(adbTouch(async () => { throw new Error('the link broke'); }), /the link broke/);
  assert.deepEqual([adbTouchedJustNow(), runs()], [true, false]);
  let end = (): void => {};
  const long = adbTouch(() => new Promise<void>((resolve) => { end = resolve; }));
  assert.equal(await adbTouch(async () => 'done'), 'done');
  assert.equal(runs(), true, 'the longer one still runs');
  end();
  await long;
  assert.equal(runs(), false);
});

test('the phone and this PC mean the same by "just now"', () => {
  const java = readFileSync(new URL('../../../../android/app/src/main/java/com/teydralab/autark/android/LastTap.java', import.meta.url), 'utf8');
  assert.equal(Number(/ NEAR_MS = ([\d_]+);/.exec(java)?.[1]?.replaceAll('_', '')), NEAR_MS);
});
