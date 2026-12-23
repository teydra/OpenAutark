// Stanislaus 22.12.2026: a profile picture this device has shown stays on it and is there at the next start without a PC
// (ui/pwa/kept-pictures.ts under ui/lib/files.ts pictureUrl); a changed or removed one leaves (ui/pwa/gone-pictures.ts).
// Owns: these assertions with a store in memory. Never: a real IndexedDB, how an avatar draws (own-face.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdFileUrl, pictureBlob, pictureUrl, fileUrlReady } from '../../../src/ui/lib/files.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { allAgents, cachedAt, loaded, settings } from '../../../src/ui/lib/store.ts';
import { forgetPictures, keepPicture, keptPicture, PICTURE_AGE_MS, PICTURE_MAX, PICTURES_KEEP, usePictureStore } from '../../../src/ui/pwa/kept-pictures.ts';
import { watchGonePictures } from '../../../src/ui/pwa/gone-pictures.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const id = (name: string) => name.padEnd(64, '0');

/** A disk, and a PC that answers or is away. `restart`: the page forgets what it read from the disk. */
function device(t: { after(fn: () => void): void }) {
  const disk = new Map<string, unknown>();
  const store = {
    all: async () => [...disk], put: async (key: string, value: unknown) => { disk.set(key, value); },
    drop: async (key: string) => { disk.delete(key); }, clear: async () => { disk.clear(); },
  };
  usePictureStore(store);
  const pc = { away: false, reads: [] as string[] };
  const real = { call: rpc.call, onOpen: rpc.onOpen, create: URL.createObjectURL };
  let urls = 0;
  URL.createObjectURL = (() => `blob:kept/${++urls}`) as typeof URL.createObjectURL;
  (rpc as unknown as { call: unknown }).call = async (_: string, params: { id: string }) => {
    pc.reads.push(params.id);
    if (pc.away) throw new Error('no PC');
    return { dataBase64: Buffer.from('picture').toString('base64'), mime: 'image/png' };
  };
  t.after(() => { (rpc as unknown as { call: unknown }).call = real.call; URL.createObjectURL = real.create; usePictureStore(); });
  return { disk, pc, restart: () => usePictureStore(store) };
}

test('a picture shown once is on the device: the next start draws it without a PC', async (t) => {
  const { disk, pc, restart } = device(t);
  await pictureBlob(id('a'));
  await settle();
  assert.deepEqual([...disk.keys()], [id('a')]);
  restart();
  assert.equal(await (await keptPicture(id('a')))!.text(), 'picture');
  // another picture on the disk this page has not loaded yet, and no PC
  disk.set(id('b'), { blob: new Blob(['from the disk'], { type: 'image/png' }), at: Date.now() });
  restart();
  pc.away = true;
  pc.reads.length = 0;
  const url = pictureUrl(id('b'));
  await settle();
  assert.match(url.value ?? '', /^blob:/);
  assert.deepEqual(pc.reads, [], 'nothing was asked of a PC');
});

test('only profile pictures are kept: an attachment is not', async (t) => {
  const { disk } = device(t);
  await fileUrlReady(id('attachment'));
  await settle();
  assert.equal(disk.size, 0);
});

test('a picture that did not load comes by itself when the connection opens', async (t) => {
  const opened: Array<() => void> = [];
  t.mock.method(rpc, 'onOpen', (fn: () => void) => { opened.push(fn); return () => undefined; });
  const { pc } = device(t);
  pc.away = true;
  t.after(holdFileUrl(id('late'))); // a mounted avatar
  const url = pictureUrl(id('late'));
  await settle();
  assert.equal(url.value, null);
  assert.equal(pictureUrl(id('late')), url, 'the same signal: the avatar that reads it is told');
  pc.away = false;
  for (const fn of opened) fn();
  await settle();
  assert.match(url.value ?? '', /^blob:/);
});

test('the limits: too big is not kept, the longest not drawn makes room, an old one ages out, broken rows are none', async (t) => {
  const { disk, restart } = device(t);
  const sized = (size: number) => { const blob = new Blob(['x']); Object.defineProperty(blob, 'size', { value: size }); return blob; };
  const DAY = 24 * 60 * 60 * 1000;
  await keepPicture('huge', sized(PICTURE_MAX + 1), 1);
  assert.equal(disk.size, 0);
  const fit = Math.floor(PICTURES_KEEP / PICTURE_MAX);
  for (let i = 0; i < fit; i++) await keepPicture(`p${i}`, sized(PICTURE_MAX), i + 1);
  assert.equal(disk.size, fit);
  await keptPicture('p0', 2 * DAY); // drawn again: now the newest
  await keepPicture('new', sized(PICTURE_MAX), 2 * DAY + 1);
  assert.deepEqual([disk.has('p0'), disk.has('p1'), disk.has('new')], [true, false, true]);
  await keepPicture('later', sized(10), 2 * DAY + 2 + PICTURE_AGE_MS);
  assert.deepEqual([...disk.keys()], ['later']);
  disk.set('broken', { at: 1 });
  restart();
  assert.equal(await keptPicture('broken'), undefined);
});

test('a removed device keeps none, and storage that fails or is silent never fails a caller', async (t) => {
  const { disk } = device(t);
  await keepPicture('a', new Blob(['x']));
  await forgetPictures();
  assert.equal(disk.size, 0);
  assert.equal(await keptPicture('a'), undefined);
  const fails = async () => { throw new Error('blocked'); };
  usePictureStore({ all: fails, put: fails, drop: fails, clear: fails });
  assert.equal(await keptPicture('a'), undefined);
  await keepPicture('a', new Blob(['x']));
});

test('a changed or removed picture leaves the device – never while the data is a copy or the connection is gone', (t) => {
  const before = { settings: settings.value, loaded: loaded.value, cachedAt: cachedAt.value, status: rpc.status.value };
  const dropped: string[][] = [];
  const show = (avatarFileId?: string) => { settings.value = { profile: { name: 'Sam', ...(avatarFileId ? { avatarFileId } : {}) } } as unknown as typeof settings.value; };
  const agent = (value: string) => { allAgents.value = [{ id: 'ag_1', name: 'A', avatar: { kind: 'image', value } }] as unknown as typeof allAgents.value; };
  loaded.value = true; cachedAt.value = 1; rpc.status.value = 'connecting';
  show('old'); agent('bot');
  const stop = watchGonePictures(async (gone) => { dropped.push([...gone]); });
  t.after(() => { stop(); settings.value = before.settings; loaded.value = before.loaded; cachedAt.value = before.cachedAt; rpc.status.value = before.status; allAgents.value = []; });
  settings.value = null; // nothing known, no connection
  show('new');
  assert.deepEqual(dropped, []);
  rpc.status.value = 'open';
  assert.deepEqual(dropped, [], 'still the copy');
  cachedAt.value = null; // the PC's data
  assert.deepEqual(dropped, [['old']], 'replaced while this device was away');
  agent('bot2');
  show();
  assert.deepEqual(dropped, [['old'], ['bot'], ['new']]);
});
