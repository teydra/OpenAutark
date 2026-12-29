// What the page of a phone without a company asks the Android app (ui/onboarding/phone-home.ts): each answer reaches its own
// question, an app that is silent or says no is told as such, and only the app's own word makes the page the home.
// Owns: these assertions only. Never: a DOM (test/ui/phone-home-window.test.mjs).

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { askCompany, askLook, callHome, followHome, homeLook, phoneHome, phoneLink, phoneStage, readLook } from '../../../src/ui/onboarding/phone-home.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';

interface Asked { t: string; id: string; call: string; params?: Record<string, unknown> }

/** The app's end of the port. */
function app() {
  const heard: Asked[] = [];
  const page = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: (text: string) => { heard.push(JSON.parse(text) as Asked); }, start() {}, close() {} };
  adoptPort(page as unknown as MessagePort);
  const say = (message: object) => { page.onmessage?.({ data: JSON.stringify(message) }); };
  return { say, asked: () => heard.filter((one) => one.t === 'home') };
}

afterEach(() => {
  resetNativePort();
  phoneHome.value = false;
  phoneLink.value = false;
  homeLook.value = null;
});

test('each answer goes to its question, the app\'s no is the error, and the last look asked counts', async () => {
  const phone = app();
  const [first, second] = [callHome('look'), callHome('accept', { version: 3 })];
  const [one, two] = phone.asked();
  assert.notEqual(one!.id, two!.id);
  assert.deepEqual([one!.call, one!.params, two!.call, two!.params], ['look', undefined, 'accept', { version: 3 }]);
  phone.say({ t: 'home', id: two!.id, error: 'not here' });
  phone.say({ t: 'home', id: one!.id, result: { accepted: 1 } });
  assert.deepEqual(await first, { accepted: 1 });
  await assert.rejects(second, /^Error: not here$/);

  const [before, after] = [askLook('look'), askLook('rename', { name: 'Alex' })];
  const [old, late] = phone.asked().slice(2);
  phone.say({ t: 'home', id: late!.id, result: { accepted: 1, app: '1', name: 'Alex' } });
  phone.say({ t: 'home', id: old!.id, result: { accepted: 1, app: '1' } });
  await Promise.all([before, after]);
  assert.equal(homeLook.value?.name, 'Alex', 'an older answer does not take the new name away');
});

test('no answer in ten seconds, or no app at all, is said', async (t) => {
  await assert.rejects(callHome('look'), /no answer/, 'without the app');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phone = app();
  const waits = callHome('ready');
  const ends = assert.rejects(waits, /no answer/);
  t.mock.timers.tick(10_000);
  await ends;
  assert.equal(phone.asked().length, 1);
});

test('the look: only what it may hold, and a phone where nothing was accepted', () => {
  assert.deepEqual(readLook({}), { accepted: 0, app: '', own: false });
  assert.deepEqual(readLook({ accepted: 2, app: ' 0.3.76 ', own: true, name: ' Alex ', picture: 'https://example.com/a.png', more: 'x' }), { accepted: 2, app: '0.3.76', own: true, name: 'Alex' }, 'a picture is only ever image data');
  for (const accepted of [-1, 1.5, '1', true, null]) assert.equal(readLook({ accepted }).accepted, 0, String(accepted));
  assert.equal(readLook({ own: 'yes' }).own, false);
});

test('only the app\'s word makes it the home; a link waits until the company was asked for', async () => {
  const phone = app();
  const seen: string[] = [];
  const stop = followHome(() => seen.push('home'), () => seen.push('other'));
  assert.deepEqual([phoneHome.value, seen], [false, []]);
  phone.say({ t: 'status', connected: false, home: true, link: true });
  phone.say({ t: 'status', connected: false, home: true, link: true });
  assert.deepEqual([phoneHome.value, phoneLink.value, seen], [true, true, ['home']], 'drawn once');
  const asks = askCompany();
  phone.say({ t: 'home', id: phone.asked()[0]!.id, result: {} });
  await asks;
  assert.equal(phoneLink.value, false);
  phone.say({ t: 'status', connected: true });
  assert.deepEqual(seen, ['home', 'other'], 'a company is linked: its page takes over');
  stop();
});

test('only native user slots are selectable and setup starts with the selected user, not a company code', () => {
  const look = readLook({ users: [{ slot: 2, name: ' Ada ' }, { slot: -1, name: 'Past' }, null, { name: 'Missing' }],
    slot: 2, adding: true, creating: true, begin: 'connect', creation: 'New company' });
  assert.deepEqual(look.users, [{ slot: 2, name: 'Ada' }]);
  assert.equal(look.slot, 2);
  assert.equal(look.begin, 'connect');
  assert.equal(look.creating, true);
  assert.equal(look.creation, 'New company');
  assert.equal(readLook({ users: [], begin: 'newCompany', own: true }).creation, undefined);
  assert.equal(readLook({ users: [], begin: 'newCompany' }).begin, undefined);
});

test('one picker on first launch, relaunch with a user, and +; pending setup follows proof, never a company link', () => {
  const first = { accepted: 1000000, users: [], slot: 0, picking: true };
  const existing = { ...first, users: [{ slot: 0, name: 'Jo' }] };
  assert.equal(phoneStage(readLook({ ...first, accepted: 0 }), 'who', false), 'terms');
  assert.equal(phoneStage(readLook(first), 'who', false), 'who');
  assert.equal(phoneStage(readLook(existing), 'home', false), 'who');
  assert.equal(phoneStage(readLook({ ...existing, adding: true, accepted: 0 }), 'home', false), 'who');
  const draft = { ...existing, slot: 1, picking: false, creating: true, begin: 'connect' };
  assert.equal(phoneStage(readLook({ ...draft, accepted: 0 }), 'who', false), 'terms');
  assert.equal(phoneStage(readLook(draft), 'who', false), 'connect');
  assert.equal(phoneStage(readLook(draft), 'connect', false), 'connect');
  assert.equal(phoneStage(readLook(draft), 'home', false), 'company');
  assert.equal(phoneStage(readLook(draft), 'home', true), 'home');
  assert.equal(phoneStage(readLook({ ...draft, creating: false }), 'home', false), 'home');
  assert.equal(phoneStage(readLook({ ...draft, begin: 'new' }), 'who', false), 'create');
});

test('a document switching users never draws the other slot from an empty acknowledgement', async () => {
  const phone = app();
  const original = readLook({ users: [], picking: true, accepted: 1, slot: 0 });
  homeLook.value = original;
  const choosing = askLook('choose', { begin: 'connect' });
  phone.say({ t: 'home', id: phone.asked()[0]!.id, result: {} });
  await choosing;
  assert.equal(homeLook.value, original);
});
