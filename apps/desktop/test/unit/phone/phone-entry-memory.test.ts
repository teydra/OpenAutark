// How a phone's shortcut lists are shared and kept. Only made-up answers; no phone or ADB.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PhoneEntries } from '../../../src/runtime/phone/driver.ts';
import { CUT_KEPT_MS, ENTRIES_KEPT_MS, entryMemory, readBoth } from '../../../src/runtime/phone/entries.ts';
import { NEEDS_SHORTCUTS_APP } from '../../../src/runtime/phone/old-app.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const APP = 'dev_phone0000001';
const CHAT = 'org.example.chat';
const WHOLE: PhoneEntries = { apps: [], settings: [], shortcuts: [{ package: CHAT, id: 'new_chat', label: 'New chat' }] };
const READ: PhoneEntries = { ...WHOLE, cut: true };

test('a side that failed or came too late is a hole in the list; ADB holds up a list that is there only for a while', async () => {
  const adb: PhoneEntries = { apps: [], settings: [], shortcuts: [{ package: CHAT, id: 'dynamic', label: 'Draft' }] };
  const app = async () => WHOLE;
  const fails = (code: 'unavailable' | 'cancelled', message = 'off') => async (): Promise<never> => { throw new WorkforceError(code, message); };
  const slow = (ms: number) => () => new Promise<PhoneEntries>((done) => { setTimeout(done, ms, adb); });
  const cut = async (...sides: Parameters<typeof readBoth>) => (await readBoth(...sides)).cut;
  assert.equal(await cut(app, async () => adb), undefined);
  assert.equal(await cut(app, async () => undefined), undefined, 'ADB does not reach this phone: nothing was asked there');
  assert.equal(await cut(app, fails('unavailable')), true);
  assert.equal(await cut(fails('unavailable'), async () => adb), true);
  assert.equal(await cut(fails('unavailable', NEEDS_SHORTCUTS_APP), async () => adb), undefined, 'an app too old for the list says no more when it is asked again');
  assert.deepEqual(await readBoth(app, slow(300), 20), { ...WHOLE, cut: true });
  assert.equal((await readBoth(fails('unavailable'), slow(60), 20)).shortcuts[0].id, 'dynamic', 'alone it gets its whole time');
  await assert.rejects(readBoth(app, fails('cancelled')), { code: 'cancelled' });
});

test('a list is kept for a short while, read again when asked fresh, and two at once read it once', async () => {
  let now = 0;
  let read = 0;
  const list = entryMemory(() => now);
  const ask = (fresh?: boolean, phone = 'a') => list(phone, async () => { read++; return WHOLE; }, fresh);
  assert.deepEqual((await Promise.all([ask(), ask()])).map((entries) => entries.cached), [undefined, undefined]);
  assert.equal(read, 1);
  now = ENTRIES_KEPT_MS - 1;
  assert.equal((await ask()).cached, true);
  await ask(false, 'b');
  assert.equal(read, 2, 'each phone has its own');
  assert.equal((await ask(true)).cached, undefined);
  now += ENTRIES_KEPT_MS;
  assert.equal((await ask()).cached, undefined);
  assert.equal(read, 4);
});

test('a list with a hole is read again sooner, and the list of a phone that is gone does not stay', async () => {
  let now = 0;
  const kept = new Map();
  const list = entryMemory(() => now, kept);
  const ask = async (entries: PhoneEntries, phone = 'a') => (await list(phone, async () => entries)).cached;
  await ask(READ);
  await ask(WHOLE, 'gone');
  now = CUT_KEPT_MS - 1;
  assert.equal(await ask(WHOLE), true, 'long enough to open what it holds');
  now = CUT_KEPT_MS;
  assert.equal(await ask(WHOLE), undefined);
  now = ENTRIES_KEPT_MS;
  assert.equal(await ask(WHOLE), true, 'a whole one stays');
  assert.deepEqual([...kept.keys()], ['a']);
});

test('two readers both respect a refusal; neither starts another read', async () => {
  const list = entryMemory();
  const denied = new WorkforceError('forbidden', 'Agents off.');
  await list(APP, async () => WHOLE);
  const first = list(APP, async () => { throw denied; }, true);
  const second = list(APP, async () => WHOLE);
  await Promise.all([first, second].map((read) => assert.rejects(read, { code: 'forbidden' })));
  await assert.rejects(readBoth(async () => WHOLE, async () => { throw denied; }), { code: 'forbidden' });
});

test('when a refresh is cancelled the next reader retries for both, and its answer replaces the old one', async () => {
  const list = entryMemory();
  await list(APP, async () => WHOLE);
  const owner = list(APP, async () => { throw new WorkforceError('cancelled', 'Stopped.'); }, true);
  const next = list(APP, async () => { throw new WorkforceError('forbidden', 'Agents off.'); }, true);
  const waiting = list(APP, async () => WHOLE, true);
  await Promise.all([assert.rejects(owner, { code: 'cancelled' }), assert.rejects(next, { code: 'forbidden' }), assert.rejects(waiting, { code: 'forbidden' })]);
  assert.equal((await list(APP, async () => WHOLE)).cached, undefined);
});
