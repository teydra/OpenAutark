// 24.12.2026: on the phone a chat shows its pictures and plays its voice messages without a connection, also after the app
// was stopped: what was loaded or sent here once is read from this phone (pwa/kept-files.ts), not from the PC again.
// Owns: these assertions through the page's own file calls (lib/files.ts), a storage in memory and a fake link.
// Never: the store's limits (kept-files.test.ts), or a WebView.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryIdb } from './memory-idb.ts';

// inside the Android app (before the modules under test read it)
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l' } });
const idb = memoryIdb();
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { restartFileStore } = await import('../../../src/ui/pwa/kept-files.ts');
type Files = typeof import('../../../src/ui/lib/files.ts');
/** The page's file module as a new start of the app has it: nothing in its memory, what is on the phone stays. */
const start = (n: number) => { restartFileStore(); return import(`../../../src/ui/lib/files.ts?start=${n}`) as Promise<Files>; };

const PICTURE = Buffer.from('a picture, as its PC holds it');
const VOICE = Buffer.from('a voice message, a little longer than the picture');

/** The link: `online` answers files.piece and uploads, else every ask ends at once (a refusal, so a wrong ask shows at once). `halves`: a file comes in two pieces, each only after it. */
function link(t: { after(fn: () => void): void }) {
  const real = rpc.call;
  const create = URL.createObjectURL;
  const state = { online: true, asked: [] as string[], shown: [] as Blob[], halves: undefined as Promise<void> | undefined };
  URL.createObjectURL = ((blob: Blob) => { state.shown.push(blob); return `blob:fake/${state.shown.length}`; }) as typeof URL.createObjectURL;
  (rpc as unknown as { call: unknown }).call = async (method: string, params: { id: string; offset: number; name: string; mime: string; dataBase64: string }) => {
    state.asked.push(method);
    if (!state.online) throw Object.assign(new Error('no connection'), { code: 'not_found' });
    if (method === 'files.upload') return { id: `sent-${params.name}`, name: params.name, mime: params.mime, size: Buffer.from(params.dataBase64, 'base64').length, createdAt: 1 };
    assert.equal(method, 'files.piece');
    const voice = params.id.startsWith('voice');
    const bytes = voice ? VOICE : PICTURE;
    const half = Math.floor(bytes.length / 2);
    const part = !state.halves ? bytes : params.offset ? bytes.subarray(half) : bytes.subarray(0, half);
    await state.halves;
    return { data: part.toString('base64'), size: bytes.length, mime: voice ? 'audio/webm' : 'image/png' };
  };
  t.after(() => { (rpc as unknown as { call: unknown }).call = real; URL.createObjectURL = create; });
  return state;
}
const settled = () => new Promise((done) => setTimeout(done, 50));

test('a picture and a voice message shown once are there at the next start without a connection', async (t) => {
  const page = link(t);
  const before = await start(1);
  await before.fileUrlReady('picture-1');
  await before.fileUrlReady('voice-1', before.PHONE_FILE_MAX);
  await settled();

  page.online = false;
  page.asked.length = 0;
  page.shown.length = 0;
  const after = await start(2);
  assert.match(await after.fileUrlReady('picture-1'), /^blob:/);
  assert.match(await after.fileUrlReady('voice-1', after.PHONE_FILE_MAX), /^blob:/);
  assert.deepEqual(page.asked, [], 'nothing was asked of the PC');
  assert.deepEqual([page.shown[0]?.type, Buffer.from(await page.shown[0]!.arrayBuffer()).toString()], ['image/png', PICTURE.toString()]);
  assert.equal(Buffer.from(await page.shown[1]!.arrayBuffer()).toString(), VOICE.toString());
});

test('what was sent from this phone is kept from the sending, not loaded back', async (t) => {
  const page = link(t);
  const sending = await start(3);
  const attachment = await sending.uploadFile(new Blob([VOICE], { type: 'audio/webm' }), 'take.webm');
  await settled();
  page.online = false;
  page.asked.length = 0;
  const after = await start(4);
  assert.match(await after.fileUrlReady(attachment.fileId, after.PHONE_FILE_MAX), /^blob:/);
  assert.deepEqual(page.asked, []);
  assert.equal(page.shown.at(-1)?.type, 'audio/webm');
});

test('a phone slow to read its own storage shows what it holds all the same, and asks the PC for no further piece', async (t) => {
  const page = link(t);
  await (await start(5)).fileUrlReady('picture-2');
  await settled();
  page.asked.length = 0;
  const after = await start(6);
  let storage = () => undefined as void;
  let pc = () => undefined as void;
  const held = new Promise<void>((go) => { storage = go; });
  page.halves = new Promise<void>((go) => { pc = go; });
  idb.late = (key) => (key === 'file-facts:' ? held : undefined);
  t.after(() => { idb.late = undefined; });
  const read = after.readStored('picture-2', after.PREVIEW_MAX);
  for (let i = 0; i < 100 && !page.asked.length; i++) await settled();
  assert.deepEqual(page.asked, ['files.piece'], 'the storage did not answer in time');
  storage();
  const first = await Promise.race([read, new Promise((done) => { setTimeout(done, 3_000).unref(); })]);
  assert.ok(first instanceof Blob, 'there before the PC has sent anything');
  assert.equal(Buffer.from(await first.arrayBuffer()).toString(), PICTURE.toString());
  pc();
  await settled();
  assert.deepEqual(page.asked, ['files.piece'], 'its second half is not asked for');
});
