// 08.12.2026: a 25.5 MB video from a chat showed only a file icon on the phone – the page read at most 8 MiB over its
// link (its 12 MB light copy included) and a save stopped at 25 MiB. Inside a phone app a load the person asks for takes
// a file of any size (25.12.2026, before: 100 MB), and a save streams to the app piece by piece up to what the app says it takes.
// 24.12.2026: what was saved stays on the phone too, and a load goes on the moment the connection is back.
// Owns: these assertions with a fake link and a fake port. Never: a WebView.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryIdb } from './memory-idb.ts';

// inside the Android app (before the modules under test read it)
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l' } });
const { fileUrlReady, ANY_SIZE } = await import('../../../src/ui/lib/files.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { adoptPort, resetNativePort } = await import('../../../src/ui/pwa/native-port.ts');
const { saveFile } = await import('../../../src/ui/workspace/media-save.ts');
const { restartFileStore } = await import('../../../src/ui/pwa/kept-files.ts');

const MiB = 1024 * 1024;
const EXPORT = 26_715_700; // the video itself
const LIGHT = 12_571_092; // its light preview copy
const byteAt = (offset: number) => (offset * 31) % 251;

/** files.piece over the link: 1 MiB pieces of a file of `size` bytes; from `ends` on the PC refuses. */
function fakeLink(t: { after(fn: () => void): void }, size: number, ends = size) {
  const real = rpc.call;
  const create = URL.createObjectURL;
  const asked: number[] = [];
  const made: Blob[] = [];
  URL.createObjectURL = ((blob: Blob) => { made.push(blob); return `blob:fake/${made.length}`; }) as typeof URL.createObjectURL;
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { id: string; offset: number }) => {
    assert.equal(method, 'files.piece');
    asked.push(params.offset);
    if (params.offset >= ends) throw Object.assign(new Error('gone'), { code: 'not_found' });
    const bytes = Buffer.alloc(Math.min(MiB, size - params.offset));
    for (let i = 0; i < bytes.length; i++) bytes[i] = byteAt(params.offset + i);
    return { data: bytes.toString('base64'), size, mime: 'video/mp4' };
  };
  t.after(() => { (rpc as unknown as { call: unknown }).call = real; URL.createObjectURL = create; });
  return { asked, made };
}

/** The app behind the port: its 'status' (saveMax from 0.3.39 on) and the download chunks it got; it goes away after `takes` of them. */
function fakeApp(t: { after(fn: () => void): void }, status: Record<string, unknown>, takes = Infinity) {
  resetNativePort();
  const chunks: Array<{ seq: number; last: boolean; data: string; name: string; mime: string }> = [];
  const port = { postMessage: (data: unknown) => { const msg = JSON.parse(String(data)); if (msg.t === 'download' && chunks.push(msg) >= takes) resetNativePort(); }, close: () => undefined, onmessage: null as ((event: { data: string }) => void) | null };
  adoptPort(port as unknown as MessagePort);
  port.onmessage?.({ data: JSON.stringify({ t: 'status', connected: true, ...status }) });
  t.after(() => resetNativePort());
  return chunks;
}

const file = (size: number, id: string) => ({ id: id.repeat(64), name: 'export.mp4', mime: 'video/mp4', size, createdAt: 0 });

test('the light copy a player asks for loads whole over the link, past the 8 MiB a page loads by itself', async (t) => {
  const { made } = fakeLink(t, LIGHT);
  assert.match(await fileUrlReady('a'.repeat(64), ANY_SIZE), /^blob:fake\//, 'asked for, it loads');
  assert.equal(made.at(-1)?.size, LIGHT);
  await assert.rejects(fileUrlReady('e'.repeat(64)), /12\.0 MB, over the 8 MB limit/, 'by itself the page does not take it');
});

test('a file of 3 GB somebody asks for is not refused for its size', async (t) => {
  const { asked } = fakeLink(t, 3 * 1024 * MiB, 2 * MiB);
  await assert.rejects(fileUrlReady('7'.repeat(64)), /over the 8 MB limit/, 'by itself the page does not take it');
  await assert.rejects(fileUrlReady('7'.repeat(64), ANY_SIZE), /gone/, 'only its PC ends this load, at the third piece');
  assert.deepEqual([...new Set(asked)], [0, MiB, 2 * MiB]);
});

test('a refusal for size is not asked again on every draw', async (t) => {
  const { asked } = fakeLink(t, LIGHT);
  await assert.rejects(fileUrlReady('b'.repeat(64)));
  await assert.rejects(fileUrlReady('b'.repeat(64)));
  assert.deepEqual(asked, [0], 'one piece spent, not one per redraw');
});

test('Save to phone: the 25.5 MB video goes into the app piece by piece', async (t) => {
  const { asked, made } = fakeLink(t, EXPORT);
  const chunks = fakeApp(t, { saveMax: 100 * MiB });
  const shares: number[] = [];
  assert.equal(await saveFile(file(EXPORT, 'c'), undefined, (share) => shares.push(share)), 'phone');
  assert.equal(asked.length, 26);
  assert.deepEqual(chunks.map((chunk) => chunk.seq), [...chunks.keys()], 'in order');
  assert.deepEqual(chunks.map((chunk) => chunk.last), chunks.map((_, i) => i === chunks.length - 1), 'only the final one ends the file');
  const got = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.data, 'base64')));
  assert.equal(got.length, EXPORT);
  assert.ok([0, MiB - 1, MiB, EXPORT - 1].every((i) => got[i] === byteAt(i)), 'the bytes join back');
  assert.equal(made.length, 0, 'the page never held the file as a whole');
  assert.equal(shares.at(-1), 1);
});

test('an app that names no limit takes 25 MiB: the video is refused before a byte, with the way to get it', async (t) => {
  const { asked } = fakeLink(t, EXPORT);
  const chunks = fakeApp(t, {});
  await assert.rejects(saveFile(file(EXPORT, 'd')), /25\.5 MB, over the 25 MB limit\. Update the Autark app, or open it on your PC\./);
  assert.deepEqual([asked.length, chunks.length], [0, 0]);
});

/** A storage on the phone for one test (the others run without: node has none). */
function storage(t: { after(fn: () => void): void }) {
  const idb = memoryIdb();
  restartFileStore();
  t.after(() => { Reflect.deleteProperty(globalThis, 'indexedDB'); restartFileStore(); });
  return idb;
}
const turns = async (enough: () => boolean, most = 2_000) => { for (let i = 0; i < most && !enough(); i++) await new Promise((done) => { setImmediate(done); }); };
const joined = (chunks: Array<{ data: string }>) => Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.data, 'base64')));

test('what was saved once saves again from the phone itself, the same bytes, without asking the PC', async (t) => {
  const idb = storage(t);
  const { asked } = fakeLink(t, LIGHT);
  const chunks = fakeApp(t, { saveMax: 100 * MiB });
  assert.equal(await saveFile(file(LIGHT, 'f')), 'phone');
  const first = joined(chunks);
  await turns(() => idb.rows.has(`file:${'f'.repeat(64)}`));
  asked.length = 0;
  chunks.length = 0;
  const shares: number[] = [];
  assert.equal(await saveFile(file(LIGHT, 'f'), undefined, (share) => shares.push(share)), 'phone');
  assert.deepEqual(asked, []);
  assert.deepEqual([first.length, joined(chunks).equals(first)], [LIGHT, true]);
  assert.deepEqual([chunks.map((chunk) => chunk.last).lastIndexOf(true), chunks.filter((chunk) => chunk.last).length, shares.at(-1)], [chunks.length - 1, 1, 1]);
});

test('a save that broke off keeps nothing: the PC refused midway, or the app went away', async (t) => {
  const idb = storage(t);
  fakeLink(t, LIGHT, 3 * MiB);
  fakeApp(t, { saveMax: 100 * MiB });
  await assert.rejects(saveFile(file(LIGHT, '1')), /gone/);
  fakeLink(t, LIGHT);
  fakeApp(t, { saveMax: 100 * MiB }, 5);
  await assert.rejects(saveFile(file(LIGHT, '2')), /can't be saved here/);
  await turns(() => false, 100);
  assert.deepEqual([...idb.rows.keys()].filter((key) => key.startsWith('file')), []);
});

test('a load that waits between two tries goes on the moment the connection is back', async (t) => {
  const link = fakeLink(t, 1_000);
  const answer = rpc.call;
  const opened = new Set<() => void>();
  const real = rpc.onOpen;
  let online = false;
  Object.assign(rpc, {
    call: (async (...ask: Parameters<typeof answer>) => { if (!online) throw Object.assign(new Error('not sent'), { code: 'unavailable' }); return answer(...ask); }) as typeof answer,
    onOpen: (fn: () => void) => { opened.add(fn); return () => { opened.delete(fn); }; },
  });
  t.after(() => { rpc.onOpen = real; });
  t.mock.timers.enable({ apis: ['setTimeout'] }); // no wait ever ends by itself here
  const loading = fileUrlReady('9'.repeat(64));
  await turns(() => opened.size > 0);
  assert.deepEqual([opened.size, link.asked], [1, []], 'it waits');
  online = true;
  for (const fn of [...opened]) fn();
  assert.match(await loading, /^blob:/);
  assert.deepEqual([opened.size, link.asked], [0, [0]], 'asked once more, and nothing listens on');
});
