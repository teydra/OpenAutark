// FCMX0UP4 C and V7 : Forget, a removal by the PC (4403) and another account delete what the page keeps
// on the device – the whole IndexedDB store (offline copy, outbox 'chat-out:*', takes), localStorage, the Android app's
// encrypted copy – on Android, iPhone and in a browser alike (src/ui/pwa/local-wipe.ts, offline-cache.ts).
// Owns: these assertions only. Never: a real IndexedDB, WebView or phone (the deletion on the device is shown there).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCOUNT_KEY, checkedPhoneSession, REMOVED_WIPED_TEXT, accountOf, checkAccount, keptKeys, wipeLocalData } from '../../../src/ui/pwa/local-wipe.ts';
import type { WipeDeps, WipeStorage } from '../../../src/ui/pwa/local-wipe.ts';
import { WIPE_KEY, offlineStorageReady, storePairedToken } from '../../../src/ui/pwa/wipe-marker.ts';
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
