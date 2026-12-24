// The PDF view's sums and its packs (24.12.2026): sharp pages within a phone's memory, a pinch that keeps its place, and the files
// scripts/pdf-files.mjs puts beside the interface, read back the way the page reads them.
// Owns: these assertions only. Never: draws a PDF.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packed, pdfFiles } from '../../../../scripts/pdf-files.mjs';
import { drawScale, PAGE_PIXELS, scrollAfter, unpack, ZOOM_MAX, zoomWithin } from '../../../../src/ui/workspace/file-view/pdf/pages.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const A4 = { width: 595, height: 842 };

test('a page is drawn as sharp as the screen, and never with more pixels than a phone holds', () => {
  assert.equal(drawScale(A4, 595, 2), 2);
  const zoomed = drawScale(A4, 390 * ZOOM_MAX, 3);
  assert.ok(A4.width * A4.height * zoomed * zoomed <= PAGE_PIXELS * 1.001);
  const strip = { width: 100, height: 14_000 }; // a receipt as one long page
  assert.ok(strip.height * drawScale(strip, 390, 3) <= 8192.001);
});

test('a pinch keeps what lies under the fingers, between the whole width and ZOOM_MAX', () => {
  assert.equal(scrollAfter(300, 100, 2), 700); // the point 400 from the top is now at 800, still 100 below the edge
  assert.equal(scrollAfter(0, 100, 0.5), 0);
  assert.equal(zoomWithin(0.4), 1);
  assert.equal(zoomWithin(99), ZOOM_MAX);
});

test('a pack comes apart into the files that went in', () => {
  const files = unpack(new Uint8Array(packed([{ name: 'ä.bin', bytes: Buffer.from([1, 2]) }, { name: 'empty', bytes: Buffer.alloc(0) }, { name: 'b', bytes: Buffer.from([3]) }])));
  assert.deepEqual([...files].map(([name, bytes]) => [name, [...bytes]]), [['ä.bin', [1, 2]], ['empty', []], ['b', [3]]]);
  const cut = new Uint8Array(packed([{ name: 'a', bytes: Buffer.from([1, 2, 3]) }])).slice(0, -1);
  assert.throws(() => unpack(cut), /damaged/);
});

test("pdf.js's worker, maps, fonts and decoders lie beside the interface with their licences, its script engine does not", async () => {
  const target = await mkdtemp(path.join(os.tmpdir(), 'pdf-files-'));
  try {
    await pdfFiles(path.join(root, 'node_modules'), target);
    const read = async (name: string) => unpack(new Uint8Array(await readFile(path.join(target, name))));
    assert.ok((await read('cmaps.bin')).has('UniGB-UTF16-H.bcmap'));
    assert.ok([...(await read('fonts.bin')).keys()].some((name) => name.startsWith('LiberationSans')));
    assert.deepEqual([...(await read('wasm.bin')).keys()], ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']);
    assert.match(await readFile(path.join(target, 'worker.js'), 'utf8'), /WorkerMessageHandler/);
    const licences = await readFile(path.join(target, 'LICENSES.txt'), 'utf8');
    for (const name of ['pdf.js\n', 'LICENSE_FOXIT', 'LICENSE_LIBERATION', 'LICENSE_OPENJPEG', 'LICENSE_JBIG2', 'LICENSE_QCMS']) assert.ok(licences.includes(name), name);
  } finally { await rm(target, { recursive: true, force: true }); }
});
