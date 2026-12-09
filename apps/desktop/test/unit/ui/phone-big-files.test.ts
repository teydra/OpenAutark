// 08.12.2026: a 25.5 MB video from a chat showed only a file icon on the phone – the page read at most 8 MiB over its
// link (its 12 MB light copy included) and a save stopped at 25 MiB. Inside a phone app a load the person asks for takes
// up to PHONE_FILE_MAX, and a save streams to the app piece by piece up to what the app says it takes.
// Owns: these assertions with a fake link and a fake port. Never: a WebView.

import { test } from 'node:test';
import assert from 'node:assert/strict';

// inside the Android app (before the modules under test read it)
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l' } });
const { fileUrlReady, PHONE_FILE_MAX } = await import('../../../src/ui/lib/files.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { adoptPort, resetNativePort } = await import('../../../src/ui/pwa/native-port.ts');
const { saveFile } = await import('../../../src/ui/workspace/media-save.ts');

const MiB = 1024 * 1024;
const EXPORT = 26_715_700; // the video itself
const LIGHT = 12_571_092; // its light preview copy
const byteAt = (offset: number) => (offset * 31) % 251;

/** files.piece over the link: 1 MiB pieces of a file of `size` bytes. */
function fakeLink(t: { after(fn: () => void): void }, size: number) {
  const real = rpc.call;
  const create = URL.createObjectURL;
  const asked: number[] = [];
  const made: Blob[] = [];
  URL.createObjectURL = ((blob: Blob) => { made.push(blob); return `blob:fake/${made.length}`; }) as typeof URL.createObjectURL;
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { id: string; offset: number }) => {
    assert.equal(method, 'files.piece');
    asked.push(params.offset);
    const bytes = Buffer.alloc(Math.min(MiB, size - params.offset));
    for (let i = 0; i < bytes.length; i++) bytes[i] = byteAt(params.offset + i);
    return { data: bytes.toString('base64'), size, mime: 'video/mp4' };
  };
  t.after(() => { (rpc as unknown as { call: unknown }).call = real; URL.createObjectURL = create; });
  return { asked, made };
}

/** The app behind the port: its 'status' (saveMax from 0.3.39 on) and the download chunks it got. */
function fakeApp(t: { after(fn: () => void): void }, status: Record<string, unknown>) {
  resetNativePort();
  const chunks: Array<{ seq: number; last: boolean; data: string; name: string; mime: string }> = [];
  const port = { postMessage: (data: unknown) => { const msg = JSON.parse(String(data)); if (msg.t === 'download') chunks.push(msg); }, close: () => undefined, onmessage: null as ((event: { data: string }) => void) | null };
  adoptPort(port as unknown as MessagePort);
  port.onmessage?.({ data: JSON.stringify({ t: 'status', connected: true, ...status }) });
  t.after(() => resetNativePort());
  return chunks;
}

const file = (size: number, id: string) => ({ id: id.repeat(64), name: 'export.mp4', mime: 'video/mp4', size, createdAt: 0 });

test('the light copy a player asks for loads whole over the link, past the 8 MiB a page loads by itself', async (t) => {
  const { made } = fakeLink(t, LIGHT);
  assert.match(await fileUrlReady('a'.repeat(64), PHONE_FILE_MAX), /^blob:fake\//, 'asked for, it loads');
  assert.equal(made.at(-1)?.size, LIGHT);
  await assert.rejects(fileUrlReady('e'.repeat(64)), /12\.0 MB, over the 8 MB limit/, 'by itself the page does not take it');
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
