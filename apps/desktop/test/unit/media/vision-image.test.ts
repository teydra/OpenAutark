// B-058 G10 (media/vision-image.ts): images bound for a model. Too large ones, SVG and animated GIF get a copy through
// the host's media analyzer (a fake Host.media.image here), cached by blob id in <temp>/vision; headless, a PNG is
// shrunk here. Without a copy, what no model can take becomes a line naming media.view. B-080: bytes whose row came
// from another PC are pulled (FileStore.local) before media.view reads them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { NormalizedImage } from '../../../src/shared/api/host-bridge.ts';
import { pngSize } from '../../../src/runtime/computer/png.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import type { HostMedia } from '../../../src/runtime/host.ts';
import { MemoryLogger } from '../fakes.ts';
import { visionImage, visionInputs, type VisionServices } from '../../../src/runtime/media/vision-image.ts';
import { harness } from '../chat/harness.ts';
import { finalizeOutput } from '../../../src/runtime/tools/outputs.ts';
import { tempDir } from '../store/helpers.ts';
import { halves, SVG } from './vision-image-fixture.ts';

const COPY: NormalizedImage = { data: new Uint8Array([0xff, 0xd8, 0xff, 9]), mime: 'image/jpeg', width: 40, height: 20 };

function setup(host?: { image?: HostMedia['image'] }) {
  const h = harness();
  const temp = tempDir();
  const log = new MemoryLogger();
  const files = new Blobs({ db: h.db, blobs: path.join(temp.dir, 'blobs'), clock: h.clock, log });
  const asked: Array<Parameters<NonNullable<HostMedia['image']>>[0]> = [];
  const media = host ? { keyframes: async () => { throw new Error('unused'); }, ...(host.image ? { image: (input: Parameters<NonNullable<HostMedia['image']>>[0]) => { asked.push(input); return host.image!(input); } } : {}) } : undefined;
  const s = { files, log, paths: { temp: path.join(temp.dir, 'tmp') }, host: { ...(media ? { media } : {}) } } as unknown as VisionServices;
  const stored = async (bytes: Uint8Array, name: string, mime?: string) => {
    const ref = await files.put(bytes, name, mime);
    return { ref, path: files.path(ref.id), mime: ref.mime };
  };
  return { s, temp, asked, stored, vision: path.join(temp.dir, 'tmp', 'vision') };
}

test('visionInputs: an SVG gets the analyzer\'s copy, cached by blob id; headless it becomes a media.view line', async () => {
  const t = setup({ image: async () => COPY });
  try {
    const svg = await t.stored(SVG, 'logo.svg', 'image/svg+xml');
    assert.equal(svg.mime, 'image/svg+xml');
    const first = await visionInputs(t.s, [{ path: svg.path, mime: svg.mime }]);
    const copy = path.join(t.vision, `${svg.ref.id}.jpg`);
    assert.deepEqual(first, [{ type: 'image', path: copy, mime: 'image/jpeg' }]);
    assert.deepEqual(t.asked, [{ fileId: svg.ref.id, mime: 'image/svg+xml', maxPx: 1568 }]);
    assert.deepEqual(await visionInputs(t.s, [{ path: svg.path, mime: svg.mime }]), first, 'the second turn reads the cached copy');
    assert.equal(t.asked.length, 1);
  } finally { t.temp.cleanup(); }

  const headless = setup();
  try {
    const svg = await headless.stored(SVG, 'logo.svg', 'image/svg+xml');
    const [line] = await visionInputs(headless.s, [{ path: svg.path, mime: svg.mime }]);
    assert.equal(line.type, 'text');
    assert.match((line as { text: string }).text, /^\(Image "logo\.svg" is not attached for me to see: converting this image needs the desktop app .*media\.view/);
  } finally { headless.temp.cleanup(); }
});

test('visionInputs: headless, a big PNG is shrunk here to 1568 px (a PNG copy)', async () => {
  const t = setup();
  try {
    const big = await t.stored(halves(2000, 1000), 'wide.png');
    const [item] = await visionInputs(t.s, [{ path: big.path, mime: 'image/png' }]);
    assert.equal(item.type, 'image');
    const { path: copy, mime } = item as { path: string; mime: string };
    assert.equal(mime, 'image/png');
    assert.equal(copy, path.join(t.vision, `${big.ref.id}.png`));
    assert.deepEqual(pngSize(new Uint8Array(readFileSync(copy))), { width: 1568, height: 784 });
    assert.deepEqual(readdirSync(t.vision), [`${big.ref.id}.png`], 'no part file left');
  } finally { t.temp.cleanup(); }
});

test('visionInputs: an animated GIF gets its first frame as a copy (OpenAI reads still GIFs); without a copy it goes as it is', async () => {
  const gif = (animated: boolean) => new Uint8Array(Buffer.concat([Buffer.from('GIF89a'), Buffer.from([40, 0, 20, 0, 0x80, 0, 0]), Buffer.alloc(6), animated ? Buffer.from('!\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00', 'latin1') : Buffer.alloc(0), Buffer.from(';')]));
  const t = setup({ image: async () => COPY });
  try {
    const still = await t.stored(gif(false), 'still.gif');
    const moving = await t.stored(gif(true), 'moving.gif');
    const items = await visionInputs(t.s, [{ path: still.path, mime: 'image/gif' }, { path: moving.path, mime: 'image/gif' }]);
    assert.deepEqual(items, [{ type: 'image', path: still.path, mime: 'image/gif' }, { type: 'image', path: path.join(t.vision, `${moving.ref.id}.jpg`), mime: 'image/jpeg' }]);
    assert.deepEqual(t.asked.map((input) => input.fileId), [moving.ref.id]);
  } finally { t.temp.cleanup(); }
  const headless = setup();
  try {
    const moving = await headless.stored(gif(true), 'moving.gif');
    assert.deepEqual(await visionInputs(headless.s, [{ path: moving.path, mime: 'image/gif' }]), [{ type: 'image', path: moving.path, mime: 'image/gif' }]);
  } finally { headless.temp.cleanup(); }
});

test('16.12.2026: a tool\'s image (a full-page screenshot, an app\'s picture) reaches the model bounded in pixels; a small one as it is', async () => {
  const t = setup();
  try {
    const secrets = { redact: (value: string) => value } as never;
    const tall = Buffer.from(halves(400, 3000)).toString('base64');
    const small = Buffer.from(halves(64, 32)).toString('base64');
    const { output } = await finalizeOutput({ content: [{ type: 'image', mime: 'image/png', dataBase64: tall }, { type: 'image', mime: 'image/png', dataBase64: small }] }, { secrets, ...t.s } as never, 'browser.screenshot');
    const [big, kept] = output.content as Array<{ type: string; dataBase64: string }>;
    assert.equal(big.type, 'image');
    assert.deepEqual(pngSize(new Uint8Array(Buffer.from(big.dataBase64, 'base64'))), { width: 209, height: 1568 });
    assert.equal(kept.dataBase64, small, 'a fitting image is untouched');
  } finally { t.temp.cleanup(); }
});

test('B-080: a stored image whose row came from another PC without its bytes: `missing` pulls them before media.view shows it', async () => {
  const h = harness();
  const temp = tempDir();
  try {
    const bytes = halves(64, 32);
    const pulled: string[] = [];
    const files: Blobs = new Blobs({
      db: h.db, blobs: path.join(temp.dir, 'blobs'), clock: h.clock, log: new MemoryLogger(),
      missing: async (id) => { pulled.push(id); mkdirSync(path.dirname(files.path(id)), { recursive: true }); writeFileSync(files.path(id), bytes); return true; },
    });
    const ref = await files.put(bytes, 'from-the-server.png');
    rmSync(files.path(ref.id)); // the row is here, the bytes are on the other PC
    const s = { files, log: new MemoryLogger(), paths: { temp: path.join(temp.dir, 'tmp') }, host: {} } as unknown as VisionServices;
    const shown = await visionImage(s, { fileId: ref.id, mime: 'image/png' });
    assert.deepEqual(pulled, [ref.id], 'pulled once, before the read');
    assert.deepEqual([shown.width, shown.height, shown.converted], [64, 32, false]);
    assert.deepEqual(Buffer.from(shown.data), Buffer.from(bytes));
    assert.equal(await files.local(ref.id), files.path(ref.id), 'there now: local() pulls nothing more');
    assert.equal(pulled.length, 1);
  } finally { temp.cleanup(); }
});
