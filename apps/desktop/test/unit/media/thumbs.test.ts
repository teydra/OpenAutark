// R41 (the Media list shows real thumbnails): media/thumbs.ts through MediaService.thumb – an image is scaled by the host's
// analyzer (≤ 160 px, ≤ 48 KB), a video gives one frame at edge 160 (from its light copy when it has one); the answer is kept
// in <data>/media-thumbs and never asked again; a file the analyzer cannot read for good is kept as none, a busy or failing
// one is tried again later; one job at a time and one per file; other kinds and a host without windows make none; deleting
// the file removes its thumbnail, and the sweep removes those of files the store no longer has.
// Owns: these assertions. Never: a real analyzer window (a fake host.media).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { MediaThumbs, RETRY_LATER_MS, RETRY_SOON_MS, THUMB_BYTES, THUMB_PX, THUMBS_DIR } from '../../../src/runtime/media/thumbs.ts';
import type { MediaInfo } from '../../../src/shared/model/media.ts';
import { mp4, png, str, webmWithDuration } from './fixtures.ts';
import { mediaSetup } from './setup.ts';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

/** A fake analyzer: records each call and answers with `answer` (a value or a thrown error). */
function analyzer() {
  const calls: Array<{ op: string; input: Record<string, unknown> }> = [];
  let answer: (op: string) => unknown = (op) => (op === 'image' ? { mime: 'image/jpeg', data: JPEG, width: 160, height: 90 } : { frames: [{ atMs: 0, data: JPEG }] });
  let gate: Promise<void> = Promise.resolve();
  const run = async (op: string, input: Record<string, unknown>) => {
    calls.push({ op, input });
    await gate;
    const out = answer(op);
    if (out instanceof Error) throw out;
    return out;
  };
  const media = { image: (input: Record<string, unknown>) => run('image', input), keyframes: (input: Record<string, unknown>) => run('keyframes', input) };
  return {
    media, calls,
    answer: (next: (op: string) => unknown) => { answer = next; },
    hold: () => { let open!: () => void; gate = new Promise((resolve) => { open = resolve; }); return () => { open(); gate = Promise.resolve(); }; },
  };
}

function setup() {
  const s = mediaSetup();
  const fake = analyzer();
  (s.h.services as { host: unknown }).host = { kind: 'node', media: fake.media };
  (s.h.services as { paths: unknown }).paths = { ...s.h.services.paths, data: s.temp.dir };
  const dir = path.join(s.temp.dir, THUMBS_DIR);
  /** Stores a file and waits until the library has its row (the probe runs after the store). */
  const put = async (bytes: Uint8Array, name: string, mime: string) => { const file = await s.put(bytes, name, mime); await s.media.idle(); return file; };
  return { ...s, put, fake, dir };
}

test('an image: scaled once by the analyzer, kept on disk, then served from the cache', async () => {
  const { temp, media, put, fake, dir } = setup();
  try {
    const file = await put(png(10, 10), 'shot.png', 'image/png');
    const first = await media.thumb(file.id);
    assert.deepEqual(first, { mime: 'image/jpeg', dataBase64: Buffer.from(JPEG).toString('base64') });
    assert.deepEqual(fake.calls, [{ op: 'image', input: { fileId: file.id, mime: 'image/png', maxPx: THUMB_PX, maxBytes: THUMB_BYTES } }]);
    assert.ok(existsSync(path.join(dir, `${file.id}.jpg`)));
    assert.deepEqual(await media.thumb(file.id), first);
    assert.equal(fake.calls.length, 1, 'never made twice');
    fake.answer(() => ({ mime: 'image/png', data: PNG }));
    const other = await put(png(11, 11), 'logo.png', 'image/png');
    assert.equal((await media.thumb(other.id))?.mime, 'image/png', 'a small PNG stays a PNG');
    assert.ok(existsSync(path.join(dir, `${other.id}.png`)));
  } finally { temp.cleanup(); }
});

test('a video: one frame at edge 160 – from its light copy when it has one', async () => {
  const { temp, h, media, put, fake } = setup();
  try {
    const file = await put(mp4({ durationMs: 2000, video: { width: 320, height: 180 } }), 'clip.mp4', 'video/mp4');
    assert.equal((await media.thumb(file.id))?.mime, 'image/jpeg');
    assert.deepEqual(fake.calls.at(-1), { op: 'keyframes', input: { fileId: file.id, mime: 'video/mp4', frames: 1, edge: THUMB_PX } });
    const preview = 'c'.repeat(64);
    const thumbs = new MediaThumbs({
      services: () => ({ ...h.services, paths: { ...h.services.paths, data: path.join(temp.dir, 'other') } }) as RuntimeServices,
      get: (id) => ({ ...(media.get(id) as MediaInfo), previewFileId: preview }),
    });
    await thumbs.thumb(file.id);
    assert.deepEqual(fake.calls.at(-1), { op: 'keyframes', input: { fileId: preview, frames: 1, edge: THUMB_PX } });
    fake.answer(() => ({ frames: [] }));
    const dark = await put(webmWithDuration(1000), 'black.webm', 'video/webm');
    assert.equal(await media.thumb(dark.id), null, 'no frame: none, kept as none');
    const calls = fake.calls.length;
    assert.equal(await media.thumb(dark.id), null);
    assert.equal(fake.calls.length, calls);
  } finally { temp.cleanup(); }
});

test('none for good on bad_request; tried again after RETRY_SOON_MS (busy) or RETRY_LATER_MS (anything else)', async () => {
  const { temp, h, put, fake, dir } = setup();
  let now = 1_000_000;
  // a MediaThumbs of its own with a clock the test moves
  const s = new MediaThumbs({ services: () => h.services, get: (id) => ({ fileId: id, kind: 'image', mime: 'image/png', name: 'x', createdAt: 1, updatedAt: 1 }), now: () => now });
  try {
    const heic = await put(str('heic'), 'photo.heic', 'image/heic');
    fake.answer(() => new WorkforceError('bad_request', 'HEIC is not supported.'));
    assert.equal(await s.thumb(heic.id), null);
    assert.ok(existsSync(path.join(dir, `${heic.id}.none`)));
    fake.answer(() => ({ mime: 'image/jpeg', data: JPEG }));
    assert.equal(await s.thumb(heic.id), null, 'kept as none: never asked again');
    assert.equal(fake.calls.length, 1);

    const busy = await put(str('busy'), 'busy.png', 'image/png');
    fake.answer(() => new WorkforceError('conflict', 'The analyzer is busy.'));
    assert.equal(await s.thumb(busy.id), null);
    fake.answer(() => ({ mime: 'image/jpeg', data: JPEG }));
    assert.equal(await s.thumb(busy.id), null, 'not before RETRY_SOON_MS');
    now += RETRY_SOON_MS + 1;
    assert.equal((await s.thumb(busy.id))?.mime, 'image/jpeg');

    const broken = await put(str('broken'), 'broken.png', 'image/png');
    fake.answer(() => new Error('window crashed'));
    assert.equal(await s.thumb(broken.id), null);
    fake.answer(() => ({ mime: 'image/jpeg', data: JPEG }));
    now += RETRY_SOON_MS + 1;
    assert.equal(await s.thumb(broken.id), null, 'any other failure waits longer');
    now += RETRY_LATER_MS;
    assert.equal((await s.thumb(broken.id))?.mime, 'image/jpeg');
  } finally { temp.cleanup(); }
});

test('one analyzer job at a time, one per file; other kinds, unknown files and a host without windows make none', async () => {
  const { temp, h, media, put, fake } = setup();
  try {
    const a = await put(png(12, 12), 'a.png', 'image/png');
    const b = await put(png(13, 13), 'b.png', 'image/png');
    const open = fake.hold();
    const asks = [media.thumb(a.id), media.thumb(a.id), media.thumb(b.id)];
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(fake.calls.map((call) => call.input.fileId), [a.id], 'b waits for a; the second ask for a shares the first');
    open();
    const [one, two, three] = await Promise.all(asks);
    assert.deepEqual(one, two);
    assert.ok(three);
    assert.deepEqual(fake.calls.map((call) => call.input.fileId), [a.id, b.id]);

    const text = await put(str('hello'), 'notes.txt', 'text/plain');
    assert.equal(await media.thumb(text.id), null);
    assert.equal(await media.thumb('d'.repeat(64)), null, 'not in the library');
    await assert.rejects(media.thumb('../x'), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');
    (h.services as { host: unknown }).host = { kind: 'node' };
    const c = await put(png(14, 14), 'c.png', 'image/png');
    assert.equal(await media.thumb(c.id), null, 'headless: the list keeps its icon');
    assert.equal(fake.calls.length, 2);
  } finally { temp.cleanup(); }
});

test('deleting a file removes its thumbnail; the sweep removes those of files the store no longer has', async () => {
  const { temp, h, media, put, dir } = setup();
  try {
    const file = await put(png(15, 15), 'photo.png', 'image/png');
    await media.thumb(file.id);
    assert.ok(existsSync(path.join(dir, `${file.id}.jpg`)));
    await media.delete(file.id);
    assert.ok(!existsSync(path.join(dir, `${file.id}.jpg`)));

    const kept = await put(png(16, 16), 'kept.png', 'image/png');
    await media.thumb(kept.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${'e'.repeat(64)}.jpg`), JPEG); // its blob was cleaned up by the store
    writeFileSync(path.join(dir, `.${'f'.repeat(64)}.jpg.1.tmp`), JPEG); // a write cut off
    const thumbs = new MediaThumbs({ services: () => h.services, get: () => undefined });
    assert.equal(thumbs.sweep(), 2);
    assert.deepEqual(readdirSync(dir), [`${kept.id}.jpg`]);
  } finally { temp.cleanup(); }
});
