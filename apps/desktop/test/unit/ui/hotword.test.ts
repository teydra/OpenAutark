// 16.12.2026 "Listen for 'Hey Autark'": the page's side of the Android app's switch (src/ui/lib/hotword.ts) – the row's
// state comes only from a well-formed app message, a flip goes to the app as {t:'hotword', on}, nothing goes without a
// port, and the nav search finds the row. The wake word itself is tested in apps/android test/phoneuse/WakeWordTest.java.
// Owns: these assertions. Never: a real app or microphone.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readHotword, setHotword } from '../../../src/ui/lib/hotword.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { SECTIONS } from '../../../src/ui/settings/sections.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

test('the row follows the app\'s message, off by default, and ignores anything malformed', () => {
  assert.deepEqual(readHotword({ t: 'hotword', on: false, available: true, title: 'Listen for “Hey Autark”', text: 'Uses more battery.' }),
    { on: false, available: true, title: 'Listen for “Hey Autark”', text: 'Uses more battery.' });
  assert.equal(readHotword({ t: 'hotword', on: true }), null);
  assert.equal(readHotword({ t: 'hotword', on: 'yes', available: true }), null);
  assert.equal(readHotword({ t: 'hotword', on: true, available: false })?.title, 'Listen for “Hey Autark”', 'a default title');
  assert.equal(readHotword({ t: 'hotword', on: true, available: true, text: 'x'.repeat(900) })?.text.length, 400);
});

test('a flip goes to the app; without the app nothing is sent', async () => {
  assert.equal(setHotword(true), false);
  const channel = new MessageChannel();
  open.push(channel.port2);
  const got = new Promise<unknown>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => resolve(JSON.parse(event.data as string)); });
  adoptPort(channel.port1);
  assert.equal(setHotword(true), true);
  assert.deepEqual(await got, { t: 'hotword', on: true });
});

test('Settings search finds the switch under General', () => {
  const general = SECTIONS.find((section) => section.id === 'general');
  assert.ok(general?.keywords.includes('hey autark') && general.keywords.includes('wake word'));
});
