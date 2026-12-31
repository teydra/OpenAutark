// 22.12.2026 "Use this phone as a PC": the page's side of the Android app's switch (src/ui/lib/phone-pc.ts) – the row's state
// comes only from a well-formed app message, every state the app can be in has words that say what helps, the join code goes
// to the app's port and only when one is needed, and a PC removed on another device is seen. The app's side is tested in
// apps/android test/phonepc/PcRunTest.java, the two together on an emulator (tools/phonepc/join.sh).
// Owns: these assertions. Never: a real app, phone or company.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getPhoneProgram, livesHere, phonePcDevice, phonePcGoodbye, phonePcHint, phonePcQuestion, readPhonePc, removedElsewhere, removePhonePc, startPhonePc, stopPhonePc, type PhonePcState } from '../../../src/ui/lib/phone-pc.ts';
import { adoptPort, onNative, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { SECTIONS } from '../../../src/ui/settings/sections.ts';
import { installQuestion, phoneProgramHint, updateQuestion } from '../../../src/ui/settings/phone-clis.ts';

const open: MessagePort[] = [];
afterEach(() => { resetNativePort(); for (const port of open.splice(0)) port.close(); });

/** The app's message while nothing was ever switched on (PhonePc.state). */
const FRESH = { t: 'phonePc', available: true, on: false, state: 'off', joined: false, here: true, installed: false, fetchMb: 45, keepMb: 120, name: 'Galaxy S23 (Linux)' };
const state = (more: Record<string, unknown> = {}): PhonePcState => { const read = readPhonePc({ ...FRESH, ...more }); assert.ok(read); return read; };
const pc = (more: object = {}) => ({ id: 'dev_pc', kind: 'pc' as const, status: 'online' as const, caps: { onPhone: 'dev_phone' }, user: 1, ...more }) as unknown as Parameters<typeof phonePcDevice>[1][number];

const PHONE = pc({ id: 'dev_phone', kind: 'phone', caps: {} });

test('the row follows the app\'s message, off by default, and ignores anything malformed', () => {
  const fresh = state();
  assert.equal(fresh.on, false);
  assert.equal(fresh.phase, 'off');
  assert.equal(readPhonePc({ t: 'phonePc' }), null, 'the page\'s own question');
  assert.equal(readPhonePc({ ...FRESH, on: 'yes' }), null);
  assert.equal(readPhonePc({ ...FRESH, state: 'melting' }), null);
  assert.equal(readPhonePc({ ...FRESH, name: 'x'.repeat(900) })?.name.length, 60);
  assert.equal(state({ state: 'setup', on: true, done: 5, total: 10 }).percent, 50);
  assert.equal(state({ state: 'setup', on: true, done: 5, total: 0 }).percent, undefined, 'a server that names no size');
});

test('the plans\' programs: a row only for what the app says, with the size before and how far it is', async () => {
  assert.deepEqual(state().programs, {}, 'an older app says nothing, so there is no row');
  const { programs } = state({ on: true, state: 'on', programs: { claude: { state: 'missing', done: 0, total: 0, fetchMb: 160, keepMb: 330 }, codex: { state: 'melting' }, other: { state: 'there' } } });
  assert.deepEqual(Object.keys(programs), ['claude']);
  assert.match(installQuestion('claude', programs.claude!).body, /160 MB.*330 MB.*Wi-Fi/);
  assert.match(updateQuestion('claude', programs.claude!).body, /160 MB.*Wi-Fi/, 'an update names its size too');
  assert.match(phoneProgramHint('claude', programs.claude!), /^Not on this phone yet/);
  const hint = (more: object) => phoneProgramHint('codex', { state: 'there', done: 0, total: 0, fetchMb: 155, keepMb: 415, ...more });
  assert.equal(hint({ state: 'downloading' }), 'Getting Codex… · You can leave the app');
  assert.equal(hint({ state: 'downloading', done: 40e6, total: 155e6 }), 'Getting Codex: 40 of 155 MB · You can leave the app');
  assert.match(hint({}), /^On this phone\..*ChatGPT plans$/);
  assert.match(phoneProgramHint('copilot', { state: 'missing', done: 0, total: 0, fetchMb: 180, keepMb: 250 }), /your GitHub Copilot plans here$/);
  assert.equal(hint({ state: 'failed', error: 'No room.' }), 'No room.');
  assert.match(hint({ state: 'failed' }), /Try again/);

  assert.equal(getPhoneProgram('claude'), false, 'no app, nothing asked');
  const channel = new MessageChannel();
  open.push(channel.port2);
  const heard = new Promise<unknown>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => { resolve(JSON.parse(event.data as string)); }; });
  adoptPort(channel.port1);
  assert.equal(getPhoneProgram('claude'), true);
  assert.deepEqual(await heard, { t: 'phonePc', get: 'claude' });
});

test('the question before the first time says what is fetched, what stays and what it is called; nothing is fetched twice', () => {
  const first = phonePcQuestion(state()).body;
  assert.match(first, /45 MB/); assert.match(first, /120 MB/); assert.match(first, /Galaxy S23 \(Linux\)/); assert.match(first, /battery/);
  assert.match(first, /also for your other companies/, 'an agent\'s shell is no wall between them');
  assert.doesNotMatch(phonePcQuestion(state({ installed: true })).body, /MB/);
});

test('every state has its words, a failure says what helps', () => {
  const hint = (more: Record<string, unknown>, gone = false) => phonePcHint(state(more), gone);
  assert.equal(hint({ on: true, state: 'setup', step: 'download', done: 34, total: 100 }), 'Downloading its Linux · 34 %');
  assert.equal(hint({ on: true, state: 'setup', step: 'packages', done: 0, total: 0 }), 'Installing its programs');
  assert.equal(hint({ on: true, state: 'joining' }), 'Joining this company');
  assert.match(hint({ on: true, state: 'on' }), /^On as “Galaxy S23 \(Linux\)”/);
  assert.match(hint({ on: true, state: 'again', why: 'offline', pause: 5000 }), /connection/);
  assert.equal(hint({ on: true, state: 'again', why: 'ended', pause: 120_000 }), 'It stopped and it tries again in 2 min');
  assert.match(hint({ on: true, state: 'again', why: 'ended', pause: 5000 }), /in a moment$/);
  assert.equal(hint({ on: true, state: 'again', why: 'killed', pause: 120_000 }), 'It stopped and it tries again in 2 min');
  assert.equal(hint({ on: true, state: 'again', why: 'hangs', pause: 120_000 }), 'It did not answer and it tries again in 2 min');
  assert.equal(hint({ on: true, state: 'failed', why: 'space', needed: 350 * 1024 * 1024, free: 120 * 1024 * 1024 }), 'Not enough free space: it needs 350 MB, 120 MB are free. Free some, then try again.');
  assert.equal(hint({ on: true, state: 'failed', why: 'join', detail: 'This code was used already.' }), 'It could not join this company: This code was used already. Try again.');
  for (const why of ['offline', 'download', 'packages', 'code', 'join', 'hangs', 'killed', 'ended', 'other']) assert.match(hint({ on: true, state: 'failed', why }), /[Tt]ry again( in a few minutes)?\.$/, why);
  assert.match(hint({ on: true, state: 'failed', why: 'ended' }), /again and again/);
  assert.match(hint({ on: true, state: 'failed', why: 'hangs' }), /Restart the phone/);
  assert.match(hint({ on: true, state: 'failed', why: 'killed' }), /“Disable child process restrictions” in Developer options/, 'the name Android gives it');
  assert.match(hint({ joined: true }), /files stay/);
  assert.match(hint({ here: false }), /another of your companies/);
  assert.match(hint({ available: false }), /64-bit/);
  assert.match(hint({ on: true, state: 'on' }, true), /removed from this company/);
});

test('a company that lives on this phone itself: its own words, and no word of a PC or of a switch that would stop it', () => {
  const hint = (more: Record<string, unknown>) => phonePcHint(state(more), false);
  const own = { own: 'cmp_a', on: true, state: 'on', joined: true };
  assert.equal(livesHere(state(own)), true);
  assert.equal(livesHere(state({ ...own, here: false })), false, 'another company is on the screen');
  assert.equal(livesHere(state({ on: true, state: 'on', joined: true })), false, 'a PC\'s company, or an app that does not say it');
  assert.equal(state({ own: 7 }).own, undefined);
  assert.match(hint(own), /^This company lives on this phone.*After a restart of the phone it is back once you unlock it\.$/);
  assert.match(hint({ on: true, state: 'on' }), /^On as/);
  assert.match(hint({ here: false, own: 'cmp_a' }), /lives on this phone, and a phone has room for one/);
  assert.match(hint({ here: false, own: '' }), /is closed\. Open it with/);
  const key = { on: true, state: 'failed', why: 'key' };
  assert.match(hint({ ...own, ...key }), /Nothing was deleted\. Restart the phone/);
  assert.doesNotMatch(hint({ ...own, ...key }), /remove it/i, 'removing it would delete the company');
  assert.match(hint(key), /Restart the phone\. If that does not help, remove it here/);
});

test('the words match what the app can say', () => { // the Java names are the app's codes (PhonePc.state lowers them)
  const java = readFileSync(new URL('../../../../android/app/src/site/java/com/teydralab/autark/android/phonepc/PcRun.java', import.meta.url), 'utf8');
  const names = (kind: string) => java.match(new RegExp(`enum ${kind} \\{([^}]+)\\}`))![1]!.split(',').map((name) => name.trim().toLowerCase());
  for (const name of names('State')) assert.ok(readPhonePc({ ...FRESH, state: name }), name);
  const other = phonePcHint(state({ on: true, state: 'failed', why: 'other' }), false);
  for (const why of names('Why').filter((name) => !['none', 'ended', 'other'].includes(name))) assert.notEqual(phonePcHint(state({ on: true, state: 'failed', why }), false), other, why);
});

test('removed on another device: seen once it had joined and the list is here, never while it joins or without a list', () => {
  const joined = { on: true, state: 'on', joined: true, phone: 'dev_phone' };
  assert.equal(removedElsewhere(state(joined), [PHONE, pc()]), false);
  assert.equal(removedElsewhere(state(joined), [PHONE]), true);
  assert.equal(removedElsewhere(state(joined), [PHONE, pc({ status: 'revoked' })]), true);
  assert.equal(removedElsewhere(state(joined), [PHONE, pc({ caps: { onPhone: 'dev_other' } })]), true, 'another phone\'s PC is not this one');
  assert.equal(removedElsewhere(state(joined), [PHONE, pc({ user: 2 })]), true, 'nor is another person\'s that only says so');
  assert.equal(removedElsewhere(state(joined), undefined), false, 'no PC answers this page');
  assert.equal(removedElsewhere(state({ ...joined, state: 'joining' }), []), false);
  assert.equal(removedElsewhere(state({ ...joined, joined: false }), []), false);
  assert.equal(removedElsewhere(state({ ...joined, here: false }), []), false, 'the list is another company\'s');
  assert.equal(phonePcDevice(state(joined), [PHONE, pc({ id: 'dev_a', caps: {} }), pc()])?.id, 'dev_pc');
});

test('the goodbye says that its files go, and when its entry stays', () => {
  assert.match(phonePcGoodbye().body, /every file agents kept/);
  assert.match(phonePcGoodbye('away').body, /No PC answers now, so its entry under Devices stays/);
  assert.match(phonePcGoodbye('ceo').body, /until a CEO removes it/);
});

test('switching goes to the app, the code only when there is one; without the app nothing is sent', async () => {
  assert.equal(startPhonePc('AJ1-x'), false);
  const channel = new MessageChannel();
  open.push(channel.port2);
  const got: unknown[] = [];
  const all = new Promise<void>((resolve) => { channel.port2.onmessage = (event: MessageEvent) => { got.push(JSON.parse(event.data as string)); if (got.length === 4) resolve(); }; });
  adoptPort(channel.port1);
  startPhonePc('AJ1-x'); startPhonePc(); stopPhonePc(); removePhonePc();
  await all;
  assert.deepEqual(got, [{ t: 'phonePc', on: true, code: 'AJ1-x' }, { t: 'phonePc', on: true }, { t: 'phonePc', on: false }, { t: 'phonePc', remove: true }]);
});

test('a page that opens Settings later still gets the last state', async () => {
  const channel = new MessageChannel();
  open.push(channel.port2);
  adoptPort(channel.port1);
  const first = new Promise<void>((resolve) => { onNative('phonePc', () => resolve()); });
  channel.port2.postMessage(JSON.stringify(FRESH));
  await first;
  let late: Record<string, unknown> | undefined;
  onNative('phonePc', (msg) => { late = msg; });
  assert.equal(late?.name, 'Galaxy S23 (Linux)');
});

test('Settings search finds the switch under Devices, also by its name until 30.12.2026', () => {
  const words = SECTIONS.find((section) => section.id === 'devices')!.keywords;
  for (const name of ['use this phone as a pc', 'run agents on this phone']) assert.ok(words.includes(name), name);
});
