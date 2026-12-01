// FCMX0UP4 C and V7 : Forget, a removal by the PC (4403) and another account delete what the page keeps
// on the device – the whole IndexedDB store (offline copy, outbox 'chat-out:*', takes), localStorage, the Android app's
// encrypted copy – on Android, iPhone and in a browser alike (src/ui/pwa/local-wipe.ts, offline-cache.ts).
// Owns: these assertions only. Never: a real IndexedDB, WebView or phone (the deletion on the device is shown there).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readDraft, writeDraft } from '../../../src/ui/blocks/host.ts';
import { ACCOUNT_KEY, checkedPhoneSession, REMOVED_WIPED_TEXT, accountOf, checkAccount, forgetMemory, keptKeys, wipeLocalData } from '../../../src/ui/pwa/local-wipe.ts';
import type { WipeDeps, WipeStorage } from '../../../src/ui/pwa/local-wipe.ts';
import { WIPE_KEY, memoryOnly, offlineStorageReady, storePairedToken } from '../../../src/ui/pwa/wipe-marker.ts';
import { loaded, cachedAt } from '../../../src/ui/lib/store.ts';
import { watchOfflineCopy } from '../../../src/ui/pwa/offline-cache.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { wipeNativeCopy } from '../../../src/ui/pwa/native-wipe.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

class FakeStorage implements WipeStorage {
  values = new Map<string, string>();
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

function fake(): { deps: WipeDeps; storage: FakeStorage; idb: Map<string, unknown>; sent: Array<Record<string, unknown>> } {
  const storage = new FakeStorage();
  for (const key of ['wf.token', 'wf.revoked', 'wf.person', 'wf.lastChat', 'wf.chatTreeRecent', 'wf.pageState.x', 'wf.feedbackSending']) storage.setItem(key, 'v');
  const idb = new Map<string, unknown>([['offline', {}], ['chat-out:c1', { body: 'unsent' }], ['take:d', {}], ['todos', {}]]);
  const sent: Array<Record<string, unknown>> = [];
  return { storage, idb, sent, deps: { storage: () => storage, clear: async () => { idb.clear(); }, native: async (reason) => { sent.push({ t: 'offline.drop', reason }); } } };
}

test('C: Forget deletes the whole store, all of localStorage and the app\'s encrypted copy', async () => {
  const { deps, storage, idb, sent } = fake();
  await wipeLocalData('forget', deps);
  assert.equal(idb.size, 0, 'offline copy, outbox chat-out:*, takes – all gone');
  assert.equal(storage.length, 0);
  assert.deepEqual(sent, [{ t: 'offline.drop', reason: 'forget' }]);
});

test('C/V7: a removal by the PC (4403) deletes the outbox too, keeps only what the removed screen needs', async () => {
  const { deps, storage, idb, sent } = fake();
  await wipeLocalData('removed', deps);
  assert.equal(idb.has('chat-out:c1'), false, '4403 no longer leaves chat-out:* behind');
  assert.equal(idb.size, 0);
  assert.deepEqual([...storage.values.keys()].sort(), ['wf.person', 'wf.revoked', 'wf.token']);
  assert.deepEqual(keptKeys('removed'), ['wf.token', 'wf.revoked', 'wf.person']);
  assert.equal(sent[0].t, 'offline.drop');
});

test('C/V7: watchOfflineCopy wipes everything on 4403 – on every platform the page runs on', () => {
  let wiped = 0;
  rpc.refused.value = null;
  const stop = watchOfflineCopy({ write: async () => undefined, forget: async () => { wiped++; } });
  try {
    rpc.refused.value = 4403;
    assert.equal(wiped, 1);
  } finally { stop(); rpc.refused.value = null; }
  const source = readFileSync(new URL('../../../src/ui/pwa/offline-cache.ts', import.meta.url), 'utf8');
  assert.match(source, /options\.forget \?\? \(\(\) => wipeLocalData\('removed'\)\)/, 'the default forget is the whole wipe, not the copy\'s key alone');
});

test('C: another account on the same origin wipes the old one\'s data first; missing identity also clears unattributed data', async () => {
  const { deps, storage, idb } = fake();
  let memory = 0;
  const forget = () => { memory++; return false; };
  assert.equal(accountOf({ kind: 'device' }), 'owner');
  assert.equal(accountOf({ kind: 'person', person: { id: 'per_a', name: 'A', title: '', scopes: {} as never } }), 'person:per_a');
  assert.equal(await checkAccount({ kind: 'device' }, deps, forget), false);
  assert.equal(storage.getItem(ACCOUNT_KEY), 'owner');
  assert.equal(idb.size, 0, 'unattributed data must not be trusted');
  idb.set('chat-out:c2', {});
  assert.equal(await checkAccount({ kind: 'device' }, deps, forget), false);
  assert.equal(await checkAccount({ kind: 'person', person: { id: 'per_b', name: 'B', title: '', scopes: {} as never } }, deps, forget), true);
  assert.equal(idb.size, 0, 'the old account\'s copy and outbox are gone');
  assert.equal(memory, 2, 'memory cleared on first adoption and on switch');
  assert.equal(storage.getItem(ACCOUNT_KEY), 'person:per_b');
  assert.equal(storage.getItem('wf.token'), 'v', 'the new pairing stays');
  assert.equal(storage.getItem('wf.lastChat'), null);
});

test('C: unsent text never goes unsaid – the removed screen says it after, the Forget dialog before', () => {
  assert.match(REMOVED_WIPED_TEXT, /not sent yet/);
  const screen = readFileSync(new URL('../../../src/ui/pwa/AccessRequest.tsx', import.meta.url), 'utf8');
  assert.equal(screen.split('removedWipeConfirmed.value ? REMOVED_WIPED_TEXT').length - 1, 3, 'iPhone, removed person and removed phone each say it');
  const main = readFileSync(new URL('../../../../android/app/src/main/java/com/teydralab/autark/android/MainActivity.java', import.meta.url), 'utf8');
  assert.match(main, /FORGET_TEXT = "Sign this phone out of this company and remove its pairing here\? Messages not sent yet, drafts "/);
  assert.match(main, /setPositiveButton\("Forget", \(dialog, which\) -> forgetConfirmed\(\)\)/);
  assert.match(main, /journal\(this\)\.begin\(company, gone\);\s+OfflinePort\.clear\(this, company\);/, 'native copy and key are dropped after confirmation');
  assert.match(main, /PhoneWeb\.wipeOrigin\(web, gone, \(wiped\) -> settle/, 'the empty-origin page wipes WebView data before the pairing goes');
});

test('C: failed clear keeps the old account marker and retry clears before adopting the new one', async () => {
  const { deps, storage, idb, sent } = fake();
  storage.removeItem('wf.revoked');
  storage.setItem(ACCOUNT_KEY, 'owner');
  let attempts = 0;
  let memory = 0;
  deps.clear = async () => {
    attempts++;
    assert.equal(offlineStorageReady(storage), false);
    if (attempts === 1) throw new Error('transaction aborted');
    idb.clear();
  };
  const next = { kind: 'person' as const, person: { id: 'per_b', name: 'B', title: '', scopes: {} as never } };
  await assert.rejects(checkAccount(next, deps, () => { memory++; return false; }), /transaction aborted/);
  assert.equal(storage.getItem(WIPE_KEY), 'account');
  assert.equal(storage.getItem(ACCOUNT_KEY), null);
  assert.equal(idb.has('chat-out:c1'), true);
  assert.equal(storage.getItem('wf.token'), 'v');
  assert.equal(await checkAccount(next, deps, () => { memory++; return false; }), true);
  assert.equal(storage.getItem(ACCOUNT_KEY), 'person:per_b');
  assert.equal(idb.size, 0);
  assert.equal(attempts, 2);
  assert.equal(memory, 2);
  assert.equal(sent.length, 2);
});

test('a failed native receipt remains owed across a restart and new pairing', async () => {
  const { deps, storage } = fake();
  storage.setItem(ACCOUNT_KEY, 'owner');
  deps.native = async () => { throw new Error('receipt lost'); };
  await assert.rejects(wipeLocalData('removed', deps), /receipt lost/);
  assert.equal(storage.getItem(WIPE_KEY), 'removed');
  assert.equal(offlineStorageReady(storage), false);
  storePairedToken(storage as unknown as Storage, 'fresh-token');
  assert.equal(offlineStorageReady(storage), false);
  deps.native = async () => undefined;
  await checkAccount({ kind: 'device' }, deps, () => false);
  assert.equal(storage.getItem(WIPE_KEY), null);
  assert.equal(storage.getItem('wf.token'), 'fresh-token');
  assert.equal(offlineStorageReady(storage), true);
});

test('missing, corrupt or inaccessible identity never permits restoration', async () => {
  const { deps, storage, idb } = fake();
  storage.setItem(ACCOUNT_KEY, 'invalid');
  assert.equal(offlineStorageReady(storage), false);
  const unreadable = { getItem: () => { throw new Error('storage'); } };
  assert.equal(offlineStorageReady(unreadable), false);
  deps.storage = () => unreadable as unknown as WipeStorage;
  await assert.rejects(checkAccount({ kind: 'device' }, deps), /storage/);
  assert.equal(idb.size, 4);
});

test('a removal retries until both layers acknowledge', async () => {
  let attempts = 0;
  let succeed!: () => void;
  const success = new Promise<void>((resolve) => { succeed = resolve; });
  rpc.refused.value = null;
  const stop = watchOfflineCopy({ retryMs: 1, forget: async () => {
    if (++attempts === 1) throw new Error('failed delete');
    succeed();
  } });
  try {
    rpc.refused.value = 4403;
    await success;
    assert.equal(attempts, 2);
  } finally { stop(); rpc.refused.value = null; }
});

test('pagehide and a pending timer cannot write with account verification suspended', async () => {
  const page = new EventTarget();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: page });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: new EventTarget() });
  let writes = 0;
  rpc.status.value = 'open';
  loaded.value = true;
  cachedAt.value = null;
  checkedPhoneSession.value = true;
  const stop = watchOfflineCopy({ gapMs: 5, write: async () => { writes++; } });
  try {
    checkedPhoneSession.value = false;
    page.dispatchEvent(new Event('pagehide'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(writes, 0);
    checkedPhoneSession.value = true;
    page.dispatchEvent(new Event('pagehide'));
    assert.equal(writes, 1);
  } finally {
    stop();
    checkedPhoneSession.value = false;
    rpc.status.value = 'closed';
    loaded.value = false;
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  }
});

test('a PC that names no account wipes once, binds to the token and never opens the storage', async () => {
  const unnamed = [null, { kind: 'person' as const }, { kind: 'person' as const, person: { id: '', name: 'A', title: '', scopes: {} as never } }];
  for (const info of unnamed) {
    const { deps, storage, idb, sent } = fake();
    storage.removeItem('wf.revoked');
    storage.setItem(ACCOUNT_KEY, 'owner');
    storage.setItem('wf.draft.msg_1', '"half an answer"');
    let memory = 0;
    const forget = () => { memory++; return false; };
    assert.equal(accountOf(info), null);
    assert.equal(await checkAccount(info, deps, forget, 'mark-a'), true);
    assert.equal(idb.size, 0);
    assert.deepEqual(sent, [{ t: 'offline.drop', reason: 'account' }]);
    assert.equal(storage.getItem('wf.draft.msg_1'), null);
    assert.equal(storage.getItem('wf.token'), 'v', 'the pairing stays');
    assert.equal(offlineStorageReady(storage), false);
    assert.equal(memoryOnly(storage), true);
    assert.equal(await checkAccount(info, deps, forget, 'mark-a'), false, 'the same token: memory and settings stay');
    assert.deepEqual([memory, sent.length], [1, 1]);
    assert.equal(await checkAccount(info, deps, forget, 'mark-b'), true, 'another token is another account');
    assert.deepEqual([memory, sent.length], [2, 2]);
    assert.equal(await checkAccount({ kind: 'device' }, deps, forget, 'mark-b'), true, 'an updated PC: adopted only after a wipe');
    assert.deepEqual([memory, sent.length], [3, 3]);
    assert.equal(offlineStorageReady(storage), true);
    assert.equal(memoryOnly(storage), false);
  }
});

test('no account and no token, or a wipe that fails: neither opens the connection', async () => {
  const { deps, storage, idb } = fake();
  storage.removeItem('wf.revoked');
  storage.setItem(ACCOUNT_KEY, 'owner');
  await assert.rejects(checkAccount(null, deps, () => false, ''), /could not be verified/);
  assert.equal(idb.size, 4);
  deps.clear = async () => { throw new Error('transaction aborted'); };
  await assert.rejects(checkAccount(null, deps, () => false, 'mark-a'), /transaction aborted/);
  assert.equal(memoryOnly(storage), false);
  assert.equal(offlineStorageReady(storage), false);
});

test('another tab switched the stored account: this page still empties its own memory', async () => {
  const { deps, storage, idb } = fake();
  let memory = 0;
  const forget = () => { memory++; return false; };
  await checkAccount({ kind: 'device' }, deps, forget);
  const before = memory;
  storage.setItem(ACCOUNT_KEY, 'person:per_b'); // the other tab wiped, adopted and already keeps the new account's data
  idb.set('chat-out:new', {});
  await checkAccount({ kind: 'person', person: { id: 'per_b', name: 'B', title: '', scopes: {} as never } }, deps, forget);
  assert.equal(memory, before + 1);
  assert.equal(idb.has('chat-out:new'), true, 'the new account keeps its own data');
});

test('a widget\'s input stays in this page while the PC names no account, and goes with a wipe', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const { storage } = fake();
  storage.removeItem('wf.revoked');
  storage.setItem(ACCOUNT_KEY, 'unnamed:mark-a');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    writeDraft('msg_1', 'half an answer');
    assert.equal(readDraft('msg_1'), 'half an answer');
    assert.equal(storage.getItem('wf.draft.msg_1'), null);
    forgetMemory();
    assert.equal(readDraft('msg_1'), undefined);
    storage.setItem(ACCOUNT_KEY, 'owner');
    writeDraft('msg_1', 'kept');
    assert.equal(storage.getItem('wf.draft.msg_1'), '"kept"');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

for (const reason of ['removed', 'account'] as const) {
  test(`Android wipe (${reason}): no offline.dropped in time keeps the debt, the retry asks anew and only its own receipt settles it`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
    const agent = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'AutarkAndroid/test' } });
    const drops: Array<{ request: number; reason: string }> = [];
    const port = { onmessage: (_event: { data: unknown }) => {}, postMessage: (json: string) => { const msg = JSON.parse(json); if (msg.t === 'offline.drop') drops.push(msg); }, close() {}, start() {} };
    const receipt = (request: number) => port.onmessage({ data: { t: 'offline.dropped', request, ok: true } });
    adoptPort(port as unknown as MessagePort);
    const { deps, storage, idb } = fake();
    storage.setItem(ACCOUNT_KEY, 'person:per_old');
    deps.native = wipeNativeCopy;
    let done = false;
    let stop = () => {};
    rpc.refused.value = null;
    // a removal retries by itself (watchOfflineCopy); an account switch when loadAll asks again
    const account = () => checkAccount({ kind: 'device' }, deps, () => false).then(() => { done = true; }, () => undefined);
    try {
      if (reason === 'removed') {
        stop = watchOfflineCopy({ retryMs: 5000, forget: () => wipeLocalData('removed', deps).then(() => { done = true; }) });
        rpc.refused.value = 4403;
      } else void account();
      await flush();
      assert.equal(drops.length, 1);
      t.mock.timers.tick(3499);
      await flush();
      receipt(drops[0].request + 100);
      t.mock.timers.tick(1);
      await flush();
      assert.equal(done, false);
      assert.equal(storage.getItem(WIPE_KEY), reason, 'the wipe is still owed');
      assert.equal(offlineStorageReady(storage), false);
      assert.equal(idb.size, 0, 'the page\'s own store went at once');
      receipt(drops[0].request); // too late: its request was given up
      await flush();
      assert.equal(storage.getItem(WIPE_KEY), reason);

      if (reason === 'removed') t.mock.timers.tick(5000);
      else void account();
      await flush();
      assert.equal(drops.length, 2, 'asked again');
      assert.notEqual(drops[1].request, drops[0].request);
      assert.equal(drops[1].reason, reason);
      receipt(drops[0].request);
      await flush();
      assert.equal(done, false, 'the first request\'s receipt does not settle the second');
      receipt(drops[1].request);
      await flush();
      assert.equal(done, true);
      assert.equal(storage.getItem(WIPE_KEY), null);
      t.mock.timers.tick(60_000);
      await flush();
      assert.equal(drops.length, 2, 'settled: never asked a third time');
    } finally {
      stop();
      rpc.refused.value = null;
      resetNativePort();
      if (agent) Object.defineProperty(globalThis, 'navigator', agent);
      else Reflect.deleteProperty(globalThis, 'navigator');
    }
  });
}

test('a native post is not an acknowledgement; ignore another request and reject native errors', async () => {
  const agent = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'AutarkAndroid/test' } });
  const channel = new MessageChannel();
  adoptPort(channel.port1);
  channel.port2.onmessage = ({ data }) => {
    const req = JSON.parse(data);
    assert.equal(req.t, 'offline.drop');
    channel.port2.postMessage({ t: 'offline.dropped', request: req.request + 1, ok: true });
    channel.port2.postMessage({ t: 'offline.dropped', request: req.request, ok: req.reason === 'removed' });
  };
  try {
    await assert.rejects(wipeNativeCopy('account'), /could not confirm/);
    await wipeNativeCopy('removed');
  } finally {
    resetNativePort();
    channel.port2.close();
    if (agent) Object.defineProperty(globalThis, 'navigator', agent);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
