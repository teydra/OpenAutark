// How a phone's shortcut lists are shared and kept. Only made-up answers; no phone or ADB.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PhoneEntries } from '../../../src/runtime/phone/driver.ts';
import { CUT_KEPT_MS, ENTRIES_KEPT_MS, entryMemory, joinEntries, PhoneRouteRefused, readBoth } from '../../../src/runtime/phone/entries.ts';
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
  const waiting = list(APP, async () => WHOLE);
  await Promise.all([assert.rejects(owner, { code: 'cancelled' }), assert.rejects(next, { code: 'forbidden' }), assert.rejects(waiting, { code: 'forbidden' })]);
  assert.equal((await list(APP, async () => WHOLE)).cached, undefined);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a stopped app leaves no ADB work behind for another run already waiting on it', async () => {
  const list = entryMemory(() => 0, new Map(), 0);
  const app = Promise.withResolvers<PhoneEntries>();
  const adb = Promise.withResolvers<PhoneEntries>();
  const first = list('a', () => app.promise, false, () => adb.promise);
  let retried = 0;
  const second = list('a', async () => WHOLE, false, async () => { retried++; return undefined; });
  app.reject(new WorkforceError('cancelled', 'first run stopped'));
  await assert.rejects(first, { code: 'cancelled' });
  assert.deepEqual(await second, WHOLE);
  assert.equal(retried, 1);
  adb.reject(new WorkforceError('cancelled', 'first run stopped'));
  await tick();
  assert.deepEqual(await list('a', async () => READ), { ...WHOLE, cached: true });
});

test('a cut answer followed by an abort cannot lend its old ADB reading to the next run', async () => {
  const list = entryMemory(() => 0, new Map(), 0);
  const run = new AbortController();
  const old = Promise.withResolvers<PhoneEntries>();
  assert.deepEqual(await list('a', async () => WHOLE, false, () => old.promise, run.signal), READ);
  run.abort(new Error('run ended'));
  const next = { ...WHOLE, shortcuts: [] };
  assert.deepEqual(await list('a', async () => next, true, async () => undefined), next);
  old.reject(run.signal.reason);
  await tick();
  assert.deepEqual(await list('a', async () => READ), { ...next, cached: true });
});

test('a refusal from either route stops the reading, including its waiters', async () => {
  const blocked = async (): Promise<never> => { throw new PhoneRouteRefused('phone use off'); };
  const app = async () => WHOLE;
  const list = entryMemory();
  const first = list('a', app, false, blocked);
  const second = list('a', app);
  await Promise.all([first, second, readBoth(blocked, app)].map((answer) => assert.rejects(answer, PhoneRouteRefused)));
});

test('a late refusal drops the cut answer rather than keeping it for the next search', async () => {
  const list = entryMemory(() => 0, new Map(), 0);
  const old = Promise.withResolvers<PhoneEntries>();
  assert.deepEqual(await list('a', async () => WHOLE, false, () => old.promise), READ);
  old.reject(new PhoneRouteRefused('phone use off'));
  await tick();
  assert.deepEqual(await list('a', async () => WHOLE), WHOLE);
});

test('a read still waiting for its first usable side expires too, without writing over its replacement', async () => {
  let now = 0;
  const list = entryMemory(() => now);
  const app = Promise.withResolvers<PhoneEntries>();
  const first = list('a', () => app.promise);
  now = ENTRIES_KEPT_MS;
  const second = list('a', async () => WHOLE);
  app.resolve(READ);
  assert.deepEqual(await second, WHOLE);
  assert.deepEqual(await first, READ);
  assert.deepEqual(await list('a', async () => READ), { ...WHOLE, cached: true });
});

test('a late ADB list fills the latest reading that shared it, not another phone or an earlier answer', async () => {
  const list = entryMemory(() => 0, new Map(), 0);
  const slow = Promise.withResolvers<PhoneEntries>();
  let reads = 0;
  const adb = () => { reads++; return slow.promise; };
  const first = await list('a', async () => WHOLE, false, adb);
  assert.deepEqual(first, READ, 'the app is enough for now');
  const next = { ...WHOLE, shortcuts: [] };
  const second = await list('a', async () => next, true, adb);
  assert.deepEqual(second, { ...next, cut: true });
  assert.equal(reads, 1, 'a refresh asks the app again but not the busy link');
  await list('b', async () => WHOLE, false, async () => undefined);
  const extra: PhoneEntries = { apps: [], settings: [], shortcuts: [{ package: CHAT, id: 'later', label: 'Later' }] };
  slow.resolve(extra);
  await tick();
  assert.deepEqual(await list('a', async () => READ), { ...joinEntries(next, extra), cached: true });
  assert.deepEqual(await list('b', async () => READ), { ...WHOLE, cached: true });
  assert.deepEqual(first, READ);
  assert.deepEqual(second, { ...next, cut: true });
});

test('a stuck reading is forgotten and cannot replace a newer answer when it finally finishes', async () => {
  let now = 0;
  const list = entryMemory(() => now, new Map(), 0);
  const old = Promise.withResolvers<PhoneEntries>();
  assert.deepEqual(await list('a', async () => WHOLE, false, () => old.promise), READ);
  now = ENTRIES_KEPT_MS;
  const next = { ...WHOLE, shortcuts: [] };
  assert.deepEqual(await list('a', async () => next, false, async () => undefined), next);
  old.resolve(WHOLE);
  await tick();
  assert.deepEqual(await list('a', async () => READ), { ...next, cached: true });
});

test('a refresh already sharing a late answer keeps its own list when the first run ends', async () => {
  const list = entryMemory(() => 0, new Map(), 0);
  const run = new AbortController();
  const old = Promise.withResolvers<PhoneEntries>();
  assert.deepEqual(await list('a', async () => WHOLE, false, () => old.promise, run.signal), READ);
  const next = Promise.withResolvers<PhoneEntries>();
  const fresh = list('a', () => next.promise, true);
  run.abort();
  old.reject(run.signal.reason);
  next.resolve(WHOLE);
  assert.deepEqual(await fresh, READ);
});

test('an interrupted refresh rechecks the phone before leaving earlier matches available', async () => {
  for (const off of [false, true]) {
    const list = entryMemory();
    await list(APP, async () => WHOLE);
    const reply = Promise.withResolvers<PhoneEntries>();
    let checks = 0;
    const refresh = list(APP, () => reply.promise, true, undefined, undefined, async () => {
      checks++;
      if (off) throw new PhoneRouteRefused('Phone use is off.');
    });
    const waiting = list(APP, async () => WHOLE);
    const timeout = new WorkforceError('timeout', 'No answer.');
    reply.reject(timeout);
    await Promise.all([refresh, waiting].map((answer) => assert.rejects(answer, (error: unknown) =>
      off ? error instanceof PhoneRouteRefused : error === timeout)));
    assert.equal(checks, 1);
    assert.equal((await list(APP, async () => WHOLE)).cached, off ? undefined : true);
  }
});

for (const shared of [false, true]) test(`an answer arriving during the phone check counts (shared: ${shared})`, async () => {
  for (const off of [false, true]) {
    const list = entryMemory(() => 0, new Map(), 0);
    const slow = Promise.withResolvers<PhoneEntries>();
    if (shared) assert.deepEqual(await list(APP, async () => WHOLE, false, () => slow.promise), READ);
    const checking = Promise.withResolvers<void>();
    const checked = Promise.withResolvers<void>();
    const fresh = list(APP, async () => ({ ...WHOLE, shortcuts: [] }), true, shared ? undefined : () => slow.promise, undefined, () => {
      checking.resolve();
      return checked.promise;
    });
    await checking.promise;
    const waiter = list(APP, async () => READ);
    if (off) slow.reject(new PhoneRouteRefused('Phone use is off.'));
    else slow.resolve(WHOLE);
    // Same turn: the refresh must not need a tick for the shared observer to catch up.
    checked.resolve();
    if (off) {
      await Promise.all([fresh, waiter].map((read) => assert.rejects(read, PhoneRouteRefused)));
      assert.equal((await list(APP, async () => WHOLE)).cached, undefined);
    } else {
      const expected = joinEntries({ ...WHOLE, shortcuts: [] }, WHOLE);
      assert.deepEqual(await Promise.all([fresh, waiter]), [expected, expected]);
      assert.deepEqual(await list(APP, async () => READ), { ...expected, cached: true });
    }
  }
});

test('a stop after the phone check but before saving makes the waiting reader ask again', async () => {
  const list = entryMemory(() => 0, new Map(), 0);
  const owner = new AbortController();
  const slow = Promise.withResolvers<PhoneEntries>();
  const checking = Promise.withResolvers<void>();
  const checked = Promise.withResolvers<void>();
  const first = list(APP, async () => WHOLE, true, () => slow.promise, owner.signal, () => {
    checking.resolve();
    return checked.promise;
  });
  await checking.promise;
  const next = { ...WHOLE, shortcuts: [] };
  let retries = 0;
  const waiter = list(APP, async () => { retries++; return next; });
  slow.resolve(WHOLE);
  checked.resolve();
  queueMicrotask(() => owner.abort());
  await assert.rejects(first, { name: 'AbortError' });
  assert.deepEqual(await waiter, next);
  assert.equal(retries, 1);
  assert.deepEqual(await list(APP, async () => WHOLE), { ...next, cached: true });
});
