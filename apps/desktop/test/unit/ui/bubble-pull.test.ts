// Owner 19.11.2026: the to-do bubble's way back – the round icon in the phone's top row is pulled a little away and the
// bubble follows the finger (src/ui/pwa/bubble-pull.ts, bubble-handle.tsx, lib/header.tsx; the app's side is
// phoneuse/BubblePull.java via NativePort.java). Pure steps: a press under the slop sends nothing, the pull starts
// beyond it, then moves, then the drop at the lift; the app's state message read strictly; the header places the icon
// only in a phone row without a lead.
// Owns: these assertions. Never: a WebView, a phone or the bubble.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ICON_SIZE, PULL_SLOP, SNAP_RADIUS, bubbleStateOf, phoneUseHint, startPull } from '../../../src/ui/pwa/bubble-pull.ts';

const source = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');

test('a press under the slop sends nothing; beyond it the pull, then moves, then the drop where the finger lifts', () => {
  const pull = startPull(20, 20);
  assert.equal(pull.move(20 + PULL_SLOP - 1, 20), null, 'still a press');
  assert.equal(pull.pulled, false);
  assert.deepEqual(pull.move(24, 34), { t: 'bubble.pull', x: 24, y: 34 });
  assert.equal(pull.pulled, true);
  assert.deepEqual(pull.move(120, 300), { t: 'bubble.move', x: 120, y: 300 });
  assert.deepEqual(pull.move(121, 301), { t: 'bubble.move', x: 121, y: 301 }, 'every move follows once pulled, small ones too');
  assert.deepEqual(pull.up(140, 320), { t: 'bubble.drop', x: 140, y: 320 });
  const cancelled = startPull(0, 0);
  cancelled.move(30, 40);
  cancelled.move(60, 90);
  assert.deepEqual(cancelled.cancel(), { t: 'bubble.drop', x: 60, y: 90 }, 'a cancel drops where the last move put it');
  assert.equal(startPull(0, 0).cancel(), null, 'a cancelled press sends nothing');
  const tap = startPull(5, 5);
  tap.move(6, 6);
  assert.equal(tap.up(6, 6), null, 'a lift before the slop is the press (the click sends the plain pull)');
});

test('the app\'s state message: only true booleans count', () => {
  assert.deepEqual(bubbleStateOf({ t: 'bubble.state', available: true, out: false }), { available: true, out: false });
  assert.deepEqual(bubbleStateOf({ t: 'bubble.state', available: true, out: true }), { available: true, out: true });
  assert.deepEqual(bubbleStateOf({ t: 'bubble.state', available: 'yes', out: 1 }), { available: false, out: false });
  assert.deepEqual(bubbleStateOf({ t: 'bubble.state' }), { available: false, out: false }, 'an older app: no icon');
});

test('pushed back onto the icon it clicks in: it sits exactly on the icon\'s middle and the lift parks it; elsewhere it drops', () => {
  const home = () => ({ x: 24, y: 24 });
  const pull = startPull(24, 24, home);
  assert.deepEqual(pull.move(24 + PULL_SLOP + 2, 24), { t: 'bubble.pull', x: 24 + PULL_SLOP + 2, y: 24 });
  assert.deepEqual(pull.move(200, 300), { t: 'bubble.move', x: 200, y: 300 }, 'far away it follows the finger');
  assert.deepEqual(pull.move(24 + SNAP_RADIUS, 24), { t: 'bubble.move', x: 24, y: 24 }, 'within the radius it sits on the icon, not under the finger');
  assert.deepEqual(pull.move(24 + SNAP_RADIUS + 1, 24), { t: 'bubble.move', x: 24 + SNAP_RADIUS + 1, y: 24 }, 'just outside it lets go again');
  assert.deepEqual(pull.up(30, 20), { t: 'bubble.park', x: 24, y: 24 }, 'a lift on the icon parks the bubble');
  const away = startPull(24, 24, home);
  away.move(60, 60);
  assert.deepEqual(away.up(120, 200), { t: 'bubble.drop', x: 120, y: 200 }, 'a lift elsewhere drops it there');
  const cancelled = startPull(24, 24, home);
  cancelled.move(60, 60);
  cancelled.move(26, 26);
  assert.deepEqual(cancelled.cancel(), { t: 'bubble.drop', x: 26, y: 26 }, 'a cancel never parks');
  const hairOff = startPull(300, 300, () => ({ x: 24, y: 24 }));
  hairOff.move(310, 310); hairOff.move(30, 20);
  assert.deepEqual(hairOff.up(80, 80), { t: 'bubble.park', x: 24, y: 24 }, 'the bubble sat on the icon at the last move: the lift parks it');
  const nowhere = startPull(24, 24, () => undefined);
  nowhere.move(60, 60);
  assert.deepEqual(nowhere.up(24, 24), { t: 'bubble.drop', x: 24, y: 24 }, 'without a known icon place nothing snaps');
});

test('the icon is as big as the bubble (TodoButton DOT_DP) so it does not grow when pulled out', () => {
  const dot = Number(/DOT_DP = (\d+);/.exec(readFileSync(new URL('../../../../android/app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java', import.meta.url), 'utf8'))?.[1]);
  assert.equal(ICON_SIZE, dot);
  assert.match(source('src/ui/pwa/bubble-handle.tsx'), /width: `\$\{ICON_SIZE\}px`/);
});
test('wiring: the phone row without a lead gets the icon; the port replays the state; the app hands the steps on', () => {
  const header = source('src/ui/lib/header.tsx');
  assert.match(header, /const lead = props\.lead \?\? \(zone === 'phone' \? bubbleLead\(\) : undefined\);/);
  assert.match(header, /lead: !!lead/);
  assert.match(source('src/ui/pwa/native-port.ts'), /const REPLAYED = new Set\(\[[^\]]*'bubble\.state'\]\)/);
  const handle = source('src/ui/pwa/bubble-handle.tsx');
  assert.match(handle, /onNative\('bubble\.state'/);
  assert.match(handle, /touchAction: 'none'/, 'the page does not scroll while the icon is pulled');
  const port = readFileSync(new URL('../../../../android/app/src/main/java/com/teydralab/autark/android/NativePort.java', import.meta.url), 'utf8');
  for (const type of ['bubble.pull', 'bubble.move', 'bubble.drop', 'bubble.park', 'bubble.home', 'bubble.state']) assert.ok(port.includes(`"${type}"`), `the app knows ${type}`);
});

test('Settings reads local phone use independently of bubble visibility and hides unsupported states', () => {
  for (const out of [true, false]) {
    for (const phoneUse of [true, false]) {
      assert.equal(bubbleStateOf({ available: true, out, phoneUse }).phoneUse, phoneUse);
    }
  }
  assert.equal(bubbleStateOf({ available: false, phoneUse: false }).phoneUse, undefined);
  assert.equal(bubbleStateOf({ available: true, phoneUse: 'on' }).phoneUse, undefined);
  assert.equal(bubbleStateOf({ available: true }).phoneUse, undefined);
});

test('Settings keeps local permission after a failed attach and shows confirmation only on success', () => {
  const hint = (fields: Record<string, unknown>) => phoneUseHint(bubbleStateOf({ available: true, phoneUse: true, ...fields }));
  assert.equal(hint({}), 'Allowed · PC unconfirmed');
  assert.equal(hint({ out: true, pcConfirmed: 'true' }), 'Allowed · PC unconfirmed');
  assert.equal(hint({ pcConfirmed: false }), 'Allowed · PC unconfirmed');
  assert.equal(hint({ pcConfirmed: true }), 'Allowed · PC confirmed');
  assert.equal(hint({ phoneUse: false, pcConfirmed: true }), 'Off on this phone');
  assert.equal(hint({ available: false, pcConfirmed: true }), undefined);
  assert.equal(hint({ phoneUse: undefined, pcConfirmed: true }), undefined);
});

test('Android Devices offers one Review tap only when off and routes it to the existing disclosure', () => {
  const ui = source('src/ui/settings/DevicesGroup.tsx');
  assert.match(ui, /androidApp \? bubbleState.value : undefined/);
  assert.match(ui, /bubble\?\.phoneUse !== undefined && \(\s*<Row label="Phone use" hint=\{phoneUseHint\(bubble\)\}>/);
  assert.equal(ui.split('phoneUse.review').length, 2);
  assert.match(ui, /!bubble\.phoneUse && <button .*onClick=\{\(\) => sendNative\(\{ t: 'phoneUse.review' \}\)\}>Review</);
  const android = '../android/app/src/main/java/com/teydralab/autark/android/';
  const port = source(android + 'NativePort.java');
  assert.ok(port.includes('.put("phoneUse", phoneUse)'));
  assert.ok(port.includes('.put("pcConfirmed", phoneUse && UseLink.confirmedFor(attached))'));
  assert.match(port, /case "phoneUse.review":\s*if \(listener.inFront\(\) && UseConsent.available\(activity\) && !UseConsent.ready\(activity\)\) BubblePull.enable\(activity\);\s*break;/);
  const pull = source(android + 'phoneuse/BubblePull.java');
  assert.ok(pull.includes('state.changed(UseConsent.available(context), out(), UseConsent.ready(context))'));
  assert.ok(pull.includes('new Intent(activity, UseDisclosure.class)'));
  assert.doesNotMatch(port + pull, /UseConsent\.agree\(/);
});

test('Settings drops confirmation on PC switch and service loss while the link stays up', () => {
  for (const out of [false, true]) {
    const state = (phoneUse: boolean, pcConfirmed: boolean) =>
      bubbleStateOf({ t: 'bubble.state', available: true, out, phoneUse, pcConfirmed });
    assert.equal(phoneUseHint(state(true, true)), 'Allowed · PC confirmed');
    assert.equal(phoneUseHint(state(true, false)), 'Allowed · PC unconfirmed');
    assert.equal(phoneUseHint(state(true, true)), 'Allowed · PC confirmed');
    for (const stale of [true, false]) {
      const off = state(false, stale);
      assert.equal(off.pcConfirmed, undefined);
      assert.equal(phoneUseHint(off), 'Off on this phone');
    }
    assert.equal(phoneUseHint(state(true, false)), 'Allowed · PC unconfirmed');
  }
});
