// 2.1.98 (owner, 22.12.2026: the AI works on his phone while it is locked and its display is off): what the agent hears then – how
// the phone is, that its display went on under a cover, that a lock did nothing, that an app waits behind the lock screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { howItIs, pressedLine } from '../../../src/runtime/phone/lock-words.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const picture = { serial: 'p', mime: 'image/png', data: 'AA==', width: 10, height: 20, scale: 1, screen: { width: 10, height: 20 } };

function said(answers: Record<string, unknown>) {
  const driver = {
    available: async () => true, devices: async () => [{ serial: 'p', state: 'device', transport: 'autark-app' }], discover: async () => [],
    state: async () => ({ serial: 'p', interactive: true, locked: false, ...(answers.state as object) }),
    uiTree: async () => ({ serial: 'p', count: 1, text: '- TextView "Enter PIN" @1,1' }),
    ...Object.fromEntries(['screenshot', 'tap', 'swipe', 'open', 'key'].map((name) => [name, async () => answers[name]])),
  };
  const tools = phoneTools(driver as never);
  const ctx = { status: () => undefined, runId: 'run_1', services: { paths: {}, devices: { list: () => [] } } } as unknown as ToolContext;
  return async (name: string, args: object = {}) => JSON.stringify(await tools.find((item) => item.name === name)!.run(args as never, ctx));
}

test('the head of the tree says how the phone is; its lock screen is read, not refused', async () => {
  assert.equal(howItIs({ locked: true, interactive: false }), ' · locked, display off');
  assert.equal(howItIs({ locked: true, interactive: true }), ' · locked');
  assert.equal(howItIs({ locked: false, interactive: true }), '');
  assert.equal(howItIs(undefined), '');
  const read = await said({ state: { locked: true, interactive: false } })('phone.ui_tree');
  assert.match(read, /Phone p · locked, display off · 1 elements.*Enter PIN/);
  // the PIN page of the phone itself is no prompt over an app; Android's own prompt is named first and read too (2.1.74)
  const pin = await said({ state: { locked: true, biometric: true } })('phone.ui_tree');
  assert.match(pin, /Enter PIN/);
  assert.doesNotMatch(pin, /unlock prompt/);
  assert.match(await said({ state: { locked: false, biometric: true } })('phone.ui_tree'), /unlock prompt.*Enter PIN/);
});

test('a touch or picture that turned the display on under the cover says so, and one that did not says nothing', async () => {
  const woke = said({ tap: { woke: true }, swipe: { woke: true }, screenshot: { ...picture, woke: true } });
  assert.match(await woke('phone.tap', { x: 1, y: 1 }), /Tapped 1,1\. Its display was off: it is on now under a black cover/);
  assert.match(await woke('phone.swipe', { x1: 1, y1: 1, x2: 2, y2: 2 }), /under a black cover/);
  assert.match(await woke('phone.screenshot'), /under a black cover/);
  const lit = said({ tap: undefined, swipe: undefined, screenshot: picture });
  for (const [name, args] of [['phone.tap', { x: 1, y: 1 }], ['phone.swipe', { x1: 1, y1: 1, x2: 2, y2: 2 }], ['phone.screenshot', {}]] as const) assert.doesNotMatch(await lit(name, args), /cover|black/);
});

test('over ADB the picture of a dark display is named black', async () => {
  assert.match(await said({ screenshot: { ...picture, off: true } })('phone.screenshot'), /this picture is black: phone\.ui_tree reads/);
});

test('an app opened on a locked phone waits behind the lock screen', async () => {
  assert.match(await said({ open: { opened: 'com.whatsapp', behind: true } })('phone.open', { package: 'com.whatsapp' }), /started behind the lock screen/);
  assert.doesNotMatch(await said({ open: { opened: 'com.whatsapp' } })('phone.open', { package: 'com.whatsapp' }), /behind the lock/);
});

test('a lock that did nothing, or does not lock, says so', async () => {
  assert.match(await said({ key: { key: 'lock', already: true } })('phone.key', { key: 'lock' }), /locked and dark already, so nothing was pressed/);
  assert.match(pressedLine({ key: 'lock' }), /^The phone is locked and its display is off\.$/);
  assert.match(pressedLine({ key: 'lock', open: true }), /not locked/);
  assert.match(pressedLine({ key: 'lock', noCode: true }), /no PIN or pattern/);
  assert.match(pressedLine({ key: 'wake', dark: true }), /^Pressed wake\. The display is on under a black cover/);
  assert.doesNotMatch(pressedLine({ key: 'wakeup' }), /cover/);
  assert.match(pressedLine({ key: 'wakeup', dark: true }), /^Pressed wakeup\. The phone is open under a black cover, so to the person it looks black\. When they are at the phone and want it, show gives it to them; with nobody there I press lock when done\./);
  assert.match(pressedLine({ key: 'show' }), /^Pressed show\. The black cover is off\. An unlocked phone is open for the person now, until its display goes off; a locked one shows its lock screen\. Whoever is beside the phone sees my further steps\./);
  assert.doesNotMatch(pressedLine({ key: 'show', dark: true }), /cover is off/, 'the phone says that the cover is still up');
  assert.match(pressedLine('BACK'), /^Pressed BACK\./);
  assert.match(pressedLine('KEYCODE_WAKEUP'), /^Pressed KEYCODE_WAKEUP\. The display is on now, and whoever is beside the phone sees it\./, 'over ADB there is no cover');
});
