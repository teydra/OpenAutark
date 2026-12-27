// B-082 decision 6 (ui/lib/take-store.ts) against a fake key/value store: a held piece is listed and plays at once,
// survives a new page (same storage), works without storage (memory) and with storage that throws, uploads oldest
// first once the link is back (each one leaves the store and is reported), stops at the first failed upload, and a
// piece deleted meanwhile is neither reported nor kept. Held chips use a fileId that no file id can be and the piece's own type.
// 16.1.20: every piece belongs to its author. Nobody else at this page lists, plays or uploads it, an old piece without
// an author stays where it is, and the bytes stay until the draft that names the uploaded file is saved.
// Owns: these assertions only. Never: a real IndexedDB or upload.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HELD_PREFIX, TakeStore, heldAttachment, heldKey } from '../../../src/ui/lib/take-store.ts';
import { session } from '../../../src/ui/lib/session.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import type { FileRef } from '../../../src/shared/model/system.ts';

const owner = () => { session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as never; };
const person = (id: string) => { session.value = { kind: 'person', person: { id }, allowedMethods: [], capabilities: [] } as never; };
owner();

function fakeStorage(fail = false): KeyValue & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const check = () => { if (fail) throw new Error('blocked'); };
  return {
    data,
    get: async (key) => { check(); return data.get(key); },
    set: async (key, value) => { check(); data.set(key, value); },
    remove: async (key) => { check(); data.delete(key); },
    values: async (prefix) => { check(); return [...data.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value); },
  };
}

const wav = (bytes = 100) => new Blob([new Uint8Array(bytes)], { type: 'audio/wav' });
const ref = (name: string): FileRef => ({ id: 'f'.repeat(64), name, mime: 'audio/wav', size: 100, createdAt: 1 });

test('a held piece is listed with its owner, plays from its blob and survives a new page', async () => {
  const storage = fakeStorage();
  let clock = 1000;
  const store = new TakeStore(storage, () => clock++);
  const held = await store.hold(wav(), 'Dictation 2026-11-08 10-00.wav', 'chat-1');
  assert.equal(held.owner, 'chat-1');
  assert.equal(held.size, 100);
  assert.deepEqual((await store.list()).map((entry) => entry.key), [held.key]);
  const url = await store.url(held.key);
  assert.match(url ?? '', /^blob:/);
  assert.equal(await store.url(held.key), url, 'one URL per piece');
  const later = new TakeStore(storage);
  assert.deepEqual((await later.list()).map((entry) => entry.name), ['Dictation 2026-11-08 10-00.wav']);
  assert.ok(await later.url(held.key));
});

test('without storage, or with storage that throws, a piece is still held in memory', async () => {
  for (const storage of [null, fakeStorage(true)]) {
    const store = new TakeStore(storage);
    const held = await store.hold(wav(), 'a.wav');
    assert.deepEqual((await store.list()).map((entry) => entry.key), [held.key]);
    await store.drop(held.key);
    assert.deepEqual(await store.list(), []);
  }
});

test('flush uploads oldest first, reports each and forgets it; a failed upload ends the round and keeps the rest', async () => {
  const storage = fakeStorage();
  let clock = 1;
  const store = new TakeStore(storage, () => clock++);
  const first = await store.hold(wav(), 'one.wav', 'chat-1');
  const second = await store.hold(wav(), 'two.wav');
  let down = true;
  const uploaded: string[] = [];
  const upload = async (_blob: Blob, name: string) => { if (down) throw new Error('offline'); return ref(name); };
  await store.flush(upload, (held) => uploaded.push(held.key));
  assert.equal(uploaded.length, 0);
  assert.equal((await store.list()).length, 2);
  down = false;
  await store.flush(upload, (held, file) => uploaded.push(`${held.key}:${file.name}`));
  assert.deepEqual(uploaded, [`${first.key}:one.wav`, `${second.key}:two.wav`]);
  assert.deepEqual(await store.list(), []);
  assert.equal(storage.data.size, 0);
});

test('a piece deleted while it uploads is not reported; two flushes at once run one round', async () => {
  const store = new TakeStore(fakeStorage());
  const held = await store.hold(wav(), 'one.wav', 'chat-1');
  let release!: () => void;
  let uploads = 0;
  const upload = async (_blob: Blob, name: string) => { uploads++; await new Promise<void>((resolve) => { release = resolve; }); return ref(name); };
  const reported: string[] = [];
  const round = store.flush(upload, (entry) => reported.push(entry.key));
  assert.equal(store.flush(upload, (entry) => reported.push(entry.key)), round);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await store.drop(held.key);
  release();
  await round;
  assert.equal(uploads, 1);
  assert.deepEqual(reported, []);
  assert.deepEqual(await store.list(), []);
});

test('a held chip has a fileId no file id can be', () => {
  const chip = heldAttachment({ key: 'k1', name: 'a.wav', size: 5, at: 1 });
  assert.deepEqual(chip, { fileId: `${HELD_PREFIX}k1`, name: 'a.wav', mime: 'audio/wav', size: 5 });
  assert.equal(heldKey(chip.fileId), 'k1');
  assert.equal(heldKey('f'.repeat(64)), undefined);
  assert.doesNotMatch(chip.fileId, /^[A-Za-z0-9_.:@-]{1,128}$/, 'the runtime never keeps it in a draft');
});

test('a held compact piece keeps its own type, also on a new page', async () => {
  const storage = fakeStorage();
  const store = new TakeStore(storage);
  const held = await store.hold(new Blob([new Uint8Array(40)], { type: 'audio/ogg' }), 'Dictation 2026-11-16 10-00.ogg', 'chat-1');
  assert.equal(held.mime, 'audio/ogg');
  assert.equal(heldAttachment(held).mime, 'audio/ogg');
  const [later] = await new TakeStore(storage).list();
  assert.equal(heldAttachment(later).mime, 'audio/ogg');
  assert.equal((await store.hold(wav(), 'a.wav')).mime, 'audio/wav');
});

test('a piece belongs to its author: nobody else lists, plays or uploads it, also after a restart', async () => {
  const storage = fakeStorage();
  const store = new TakeStore(storage);
  const uploads: string[] = [];
  const upload = async (_blob: Blob, name: string) => { uploads.push(name); return ref(name); };
  const report = () => undefined;
  person('per_a');
  const held = await store.hold(wav(), 'a.wav', 'chat-1');
  for (const page of [store, new TakeStore(storage)]) {
    person('per_b');
    assert.deepEqual(await page.list(), []);
    assert.equal(await page.url(held.key), undefined);
    assert.equal(await page.take(held.key), undefined);
    await page.drop(held.key);
    await page.flush(upload, report);
    owner();
    assert.deepEqual(await page.list(), []);
    await page.flush(upload, report);
    assert.deepEqual(uploads, []);
  }
  person('per_a');
  const back = new TakeStore(storage);
  assert.deepEqual((await back.list()).map((entry) => entry.key), [held.key], 'nobody else could drop it either');
  assert.ok(await back.url(held.key));
  await back.flush(upload, report);
  assert.deepEqual(uploads, ['a.wav']);
  owner();
});

test('a write that began before a switch still lands with its author', async () => {
  const storage = fakeStorage();
  const store = new TakeStore(storage);
  person('per_a');
  const writing = store.hold(wav(), 'a.wav', 'chat-1');
  const listing = store.list();
  person('per_b');
  const held = await writing;
  assert.deepEqual(await listing, [], 'a list asked for by A is not handed to B');
  await store.hold(wav(), 'late.wav', 'chat-1', 'person:per_a');
  assert.deepEqual(await store.list(), []);
  person('per_a');
  assert.deepEqual((await store.list()).map((entry) => entry.name).sort(), ['a.wav', 'late.wav']);
  assert.ok((await store.list()).some((entry) => entry.key === held.key));
  owner();
});

test('a switch while a piece uploads: it is not reported to the next person and keeps its bytes', async () => {
  const store = new TakeStore(fakeStorage());
  person('per_a');
  await store.hold(wav(), 'one.wav', 'chat-1');
  await store.hold(wav(), 'two.wav', 'chat-1');
  const uploads: string[] = [];
  const reported: string[] = [];
  const upload = async (_blob: Blob, name: string) => { uploads.push(name); if (uploads.length === 1) person('per_b'); return ref(name); };
  const report = (_held: unknown, file: FileRef) => { reported.push(file.name); };
  await store.flush(upload, report);
  assert.equal(uploads.length, 1, 'the round ends with the switch');
  assert.deepEqual(reported, []);
  person('per_a');
  assert.equal((await store.list()).length, 2);
  await store.flush(upload, report);
  assert.deepEqual(reported.sort(), ['one.wav', 'two.wav']);
  assert.deepEqual(await store.list(), []);
  owner();
});

test('an old piece without an author is given to nobody and stays where it is', async () => {
  const storage = fakeStorage();
  const old = { key: 'old', name: 'old.wav', size: 100, at: 1, owner: 'chat-1', blob: wav() };
  storage.data.set('dictation:old', old);
  const uploads: string[] = [];
  for (const enter of [owner, () => person('per_a'), () => person('per_b')]) {
    enter();
    const store = new TakeStore(storage);
    assert.deepEqual(await store.list(), []);
    assert.equal(await store.url('old'), undefined);
    await store.flush(async (_blob, name) => { uploads.push(name); return ref(name); }, () => undefined);
  }
  assert.deepEqual(uploads, []);
  assert.equal(storage.data.get('dictation:old'), old);
  owner();
});

test('the bytes stay until the draft is saved, and a piece deleted meanwhile holds nobody up', async () => {
  const storage = fakeStorage();
  let clock = 1;
  const store = new TakeStore(storage, () => clock++);
  const first = await store.hold(wav(), 'one.wav', 'chat-1');
  const reported: string[] = [];
  let saved = false;
  const upload = async (_blob: Blob, name: string) => ref(name);
  const report = (_held: unknown, file: FileRef) => { reported.push(file.name); return saved; };
  await store.flush(upload, report);
  assert.deepEqual((await store.list()).map((entry) => entry.key), [first.key], 'the draft could not be saved');
  assert.equal(storage.data.size, 1);
  saved = true;
  await store.flush(upload, report);
  assert.deepEqual(reported, ['one.wav', 'one.wav']);
  assert.equal(storage.data.size, 0);

  const gone = await store.hold(wav(), 'gone.wav', 'chat-1');
  await store.hold(wav(), 'next.wav', 'chat-1');
  reported.length = 0;
  await store.flush(async (_blob, name) => { if (name === 'gone.wav') await store.drop(gone.key); return ref(name); }, report);
  assert.deepEqual(reported, ['next.wav']);
  assert.deepEqual(await store.list(), []);
});

test('a refused line gives its piece back under the same chip, to the author who sent it; it uploads like any other', async () => {
  owner();
  const storage = fakeStorage();
  const store = new TakeStore(storage, () => 1000);
  const held = await store.hold(wav(), 'a.wav', 'c1');
  const taken = await store.take(held.key);
  await store.drop(held.key); // the line keeps its own copy
  assert.deepEqual([await store.list(), storage.data.size], [[], 0]);
  person('per_1'); // the refusal comes while somebody else is here
  assert.equal(await store.putBack(held.key, taken!.blob, taken!.name, 'c1', 'owner'), true);
  assert.deepEqual([await store.list(), await store.url(held.key)], [[], undefined], 'nothing of it for them');
  owner();
  assert.deepEqual((await store.list()).map(({ key, name, owner: chat }) => [key, name, chat]), [[held.key, 'a.wav', 'c1']]);
  const sent: string[] = [];
  await store.flush(async (_blob, name) => { sent.push(name); return ref(name); }, () => undefined);
  assert.deepEqual([sent, storage.data.size], [['a.wav'], 0]);
  assert.equal(await new TakeStore(fakeStorage(true)).putBack('k', wav(), 'a.wav', 'c1'), false, 'storage refused: the line keeps its copy');
});

test('while nobody is known, a piece is only in memory', async () => {
  const storage = fakeStorage();
  const store = new TakeStore(storage);
  person('');
  const held = await store.hold(wav(), 'a.wav', 'chat-1');
  assert.deepEqual((await store.list()).map((entry) => entry.key), [held.key]);
  assert.equal(storage.data.size, 0);
  person('per_b');
  assert.deepEqual(await store.list(), []);
  owner();
});
