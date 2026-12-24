// 16.12.2026 "Listen for 'Hey Autark'": the page's side of the Android app's switch (src/ui/lib/hotword.ts) – the row's
// state comes only from a well-formed app message, a flip goes to the app as {t:'hotword', on}, nothing goes without a
// port, and the nav search finds the row. The wake word itself is tested in apps/android test/phoneuse/WakeWordTest.java.
// Owns: these assertions. Never: a real app or microphone.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { END_WORD } from '../../../src/shared/model/call-spoken.ts';
import { readHotword, setHotword, setHotwordAlways, setHotwordLocked } from '../../../src/ui/lib/hotword.ts';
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

test('gap b1 G2: the second switch, listening without the words, only from an app that knows it', async () => {
  const state = readHotword({ t: 'hotword', on: true, available: true, always: false, alwaysTitle: 'Without the words', alwaysText: 'Experimental.' });
  assert.deepEqual(state?.always, { on: false, title: 'Without the words', text: 'Experimental.' });
  assert.equal(readHotword({ t: 'hotword', on: true, available: true })?.always, undefined, 'an older app: no row');
  assert.equal(setHotwordAlways(true), false);
  const channel = new MessageChannel();
  open.push(channel.port2);
  const got = new Promise<unknown>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => resolve(JSON.parse(event.data as string)); });
  adoptPort(channel.port1);
  assert.equal(setHotwordAlways(true), true);
  assert.deepEqual(await got, { t: 'hotword', always: true });
});

test('the third switch, also while the phone is locked, only from an app that knows it, and its whole text fits', async () => {
  const java = readFileSync(new URL('../../../../android/app/src/main/java/com/teydralab/autark/android/phoneuse/Hotword.java', import.meta.url), 'utf8');
  const said = java.slice(java.indexOf('String lockedText()'), java.indexOf('public static void setLocked('));
  const text = [...said.matchAll(/"([^"]*)"/g)].map((part) => part[1]).join('');
  assert.ok(text.endsWith('day and night.'), 'the app\'s own text');
  const state = readHotword({ t: 'hotword', on: true, available: true, locked: false, lockedTitle: 'Also while the phone is locked', lockedText: text });
  assert.deepEqual(state?.locked, { on: false, title: 'Also while the phone is locked', text }, 'nothing of it is cut off');
  assert.equal(readHotword({ t: 'hotword', on: true, available: true })?.locked, undefined, 'an older app: no row');
  assert.equal(setHotwordLocked(true), false);
  const channel = new MessageChannel();
  open.push(channel.port2);
  const got = new Promise<unknown>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => resolve(JSON.parse(event.data as string)); });
  adoptPort(channel.port1);
  assert.equal(setHotwordLocked(true), true);
  assert.deepEqual(await got, { t: 'hotword', locked: true });
});

test('the end word people are told on the phone is the one the PC hears, and the row that tells them fits', () => {
  const java = (name: string) => readFileSync(new URL(`../../../../android/app/src/main/java/com/teydralab/autark/android/phoneuse/${name}.java`, import.meta.url), 'utf8');
  const word = /String END_WORD = "([^"]+)"/.exec(java('SpokenTurn'))?.[1] ?? '';
  assert.equal(word.toLowerCase(), END_WORD);
  const row = java('Hotword');
  const said = row.slice(row.indexOf('public static String text('), row.indexOf('public static void set('));
  const where = [.../String where = ([\s\S]*?);/.exec(said)![1].matchAll(/"([^"]*)"/g)].map((part) => part[1]).sort((a, b) => b.length - a.length)[0];
  const text = where + [...said.slice(said.lastIndexOf('return')).matchAll(/"([^"]*)"|(SpokenTurn\.END_WORD)/g)].map((part) => part[1] ?? word).join('');
  assert.ok(text.includes(`end with “${word}”`), text);
  assert.equal(readHotword({ t: 'hotword', on: true, available: true, text })?.text, text, 'nothing of it is cut off');
});

test('Settings search finds the switch under General', () => {
  const general = SECTIONS.find((section) => section.id === 'general');
  assert.ok(general?.keywords.includes('hey autark') && general.keywords.includes('wake word'));
});
