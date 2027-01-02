// The PDF view's sums and its packs (24.12.2026): sharp pages within a phone's memory, a pinch that keeps its place, the files
// scripts/pdf-files.mjs puts beside the interface, read back the way the page reads them, and the PDFs of pdf-samples-files.ts.
// Owns: these assertions only. Never: needs a window or a real document.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pdfFiles, WORKER_START } from '../../../../scripts/pdf-files.mjs';
import { getDocument, OPS, PasswordResponses, PDFWorker, VerbosityLevel, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { placeOf } from '../../../../src/ui/workspace/file-view/pdf/links.ts';
import { LEFT_OUT, pageWindow, PAGES_AT_ONCE, SCAN_LIMITS, unpack } from '../../../../src/ui/workspace/file-view/pdf/pages.ts';
import { drawingDone } from '../../../../src/ui/workspace/file-view/pdf/paper.ts';
import { files, PASSWORD } from './pdf-samples-files.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
test('long manuals mount only the range around the destination, even for a link to the last page', () => {
  assert.deepEqual(pageWindow(1, 0), { start: 0, end: 1 });
  assert.deepEqual(pageWindow(60, 59), { start: 0, end: 60 });
  const count = 1_000_000_001;
  assert.deepEqual(pageWindow(count, 0), { start: 0, end: PAGES_AT_ONCE });
  const second = pageWindow(count, PAGES_AT_ONCE);
  assert.deepEqual(second, { start: PAGES_AT_ONCE, end: PAGES_AT_ONCE * 2 });
  assert.deepEqual(pageWindow(count, second.start - PAGES_AT_ONCE), pageWindow(count, 0));
  const last = pageWindow(count, count - 1);
  assert.equal(last.end, count);
  assert.ok(last.end - last.start > 0 && last.end - last.start <= PAGES_AT_ONCE);
});

test("pdf.js's worker, maps, fonts and decoders lie beside the interface with their licences, its script engine does not", async () => {
  const target = await mkdtemp(path.join(os.tmpdir(), 'pdf-files-'));
  try {
    await pdfFiles(path.join(root, 'node_modules'), target);
    const read = async (name: string) => unpack(new Uint8Array(await readFile(path.join(target, name))));
    assert.ok((await read('cmaps.bin')).has('UniGB-UTF16-H.bcmap'));
    assert.ok([...(await read('fonts.bin')).keys()].some((name) => name.startsWith('LiberationSans')));
    assert.deepEqual([...(await read('wasm.bin')).keys()], ['jbig2.wasm', 'openjpeg.wasm']);
    const worker = await readFile(path.join(target, 'worker.js'), 'utf8');
    assert.ok(worker.startsWith(WORKER_START));
    assert.match(worker, /WorkerMessageHandler/);
    const licences = await readFile(path.join(target, 'LICENSES.txt'), 'utf8');
    for (const name of ['pdf.js\n', 'LICENSE_FOXIT', 'LICENSE_LIBERATION', 'LICENSE_OPENJPEG', 'LICENSE_JBIG2', 'LICENSE_QCMS']) assert.ok(licences.includes(name), name);
  } finally { await rm(target, { recursive: true, force: true }); }
});

const inside = (name: string) => `${path.join(root, 'node_modules/pdfjs-dist', name).replaceAll('\\', '/')}/`;
/** Opens one of the made files the way open-pdf.ts does; `passwords` are given one after another. */
function open(name: string, passwords: string[] = [], other: object = {}) {
  const { bytes } = files().find((file) => file.name === name)!;
  const task = getDocument({ ...SCAN_LIMITS, data: new Uint8Array(bytes), cMapUrl: inside('cmaps'), standardFontDataUrl: inside('standard_fonts'), wasmUrl: inside('wasm'), verbosity: VerbosityLevel.ERRORS, ...other });
  const asked: boolean[] = []; // for each question: was it because of a wrong password?
  task.onPassword = (give: (password: string) => void, reason: number) => { asked.push(reason === PasswordResponses.INCORRECT_PASSWORD); give(passwords[asked.length - 1]!); };
  return { task, asked };
}
async function read<T>(name: string, use: (pdf: PDFDocumentProxy) => Promise<T>, other?: object): Promise<T> {
  const { task } = open(name, [], other);
  try { return await use(await task.promise); } finally { await task.destroy(); }
}
const words = async (pdf: PDFDocumentProxy, number: number) => (await (await pdf.getPage(number)).getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' ');

// Outside a browser pdf.js draws with its optional native canvas; a PC whose policy blocks that file cannot draw here.
const noCanvas = await import('@napi-rs/canvas').then(() => false as const, () => 'pdf.js has no canvas on this machine');

/** The scan on a page as drawn: white above its black stripe, and the stripe. */
async function stripe(pdf: PDFDocumentProxy, number: number) {
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale: 0.25 });
  const factory = pdf.canvasFactory as { create(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } }; // pdf.js types it as object
  const { canvas, context } = factory.create(Math.floor(viewport.width), Math.floor(viewport.height));
  await drawingDone(page, page.render({ canvas, viewport }));
  return [20, 100].map((y) => context.getImageData(70, y, 1, 1).data[0]);
}

test('an office scan draws at 300 and at 600 dpi', { skip: noCanvas }, async () => {
  await read('scans.pdf', async (pdf) => {
    assert.deepEqual(await stripe(pdf, 1), [255, 0]);
    assert.deepEqual(await stripe(pdf, 2), [255, 0]);
  });
});

test('a page whose commands end in an error never counts as drawn, also on a redraw', { skip: noCanvas }, async () => {
  await read('scans.pdf', async (pdf) => {
    assert.deepEqual(await stripe(pdf, 1), [255, 0]);
    await assert.rejects(stripe(pdf, 2), /Image exceeded maximum allowed size/);
    await assert.rejects(stripe(pdf, 2), /Image exceeded maximum allowed size/);
  }, { maxImageSize: 24_000_000, stopAtErrors: true });
});

test('what pdf.js leaves out costs only that detail, and the worker says that something is missing', async (t) => {
  const said: unknown[] = [];
  const log = {} as Console;
  new Function('console', 'postMessage', WORKER_START)(log, (message: unknown) => said.push(message));
  t.mock.method(console, 'warn', log.warn); // without a browser the worker runs in here
  const worker = new PDFWorker({ verbosity: VerbosityLevel.WARNINGS });
  const missing = (name: string, number: number, other = {}) => read(name, async (pdf) => {
    said.length = 0;
    const page = await pdf.getPage(number);
    const { fnArray } = await page.getOperatorList();
    if (name === 'broken parts.pdf') {
      assert.ok(fnArray.includes(OPS.showText));
      assert.match(await words(pdf, number), /bleibt lesbar/);
    }
    return [...new Set(said)];
  }, { worker, ...other });
  try {
    for (const number of [1, 2, 3]) assert.deepEqual(await missing('broken parts.pdf', number), [LEFT_OUT], `page ${number}`);
    assert.deepEqual(await missing('broken parts.pdf', 4), []);
    assert.deepEqual(await missing('scans.pdf', 2, { maxImageSize: 24_000_000 }), [LEFT_OUT]);
    for (const name of ['invoice.pdf', 'pictures.pdf', 'borrowed fonts.pdf', 'scans.pdf']) assert.deepEqual(await missing(name, 1), [], name);
    console.warn('Warning: TT: undefined function: 21');
    assert.deepEqual(said, []);
  } finally { worker.destroy(); }
});

test('the made PDFs hold what a person is sent: umlauts, letters the file does not bring, pages of every direction', async () => {
  assert.match(await read('invoice.pdf', (pdf) => words(pdf, 1)), /Übungsstraße 12.*619,92 €/);
  assert.match(await read('borrowed fonts.pdf', (pdf) => words(pdf, 1)), /Größe, Maß.*日本語の文書/);
  const shapes = await read('high and wide.pdf', async (pdf) => {
    const out: number[][] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) { const { width, height, rotation } = (await pdf.getPage(number)).getViewport({ scale: 1 }); out.push([width, height, rotation]); }
    return out;
  });
  assert.deepEqual(shapes, [[595, 842, 0], [842, 595, 0], [842, 595, 90], [226, 600, 0]]);
});

test('a line of the table of contents leads to its page and height, one to a missing place leads nowhere', async () => {
  await read('contract, 60 pages.pdf', async (pdf) => {
    const targets = (await (await pdf.getPage(1)).getAnnotations()).map((note) => note.dest as unknown);
    assert.equal(targets.length, 9);
    assert.deepEqual(await placeOf(pdf, targets[3]), { page: 29, down: (842 - 790) / 842 });
    assert.deepEqual(await placeOf(pdf, 'ende'), { page: 59, down: 0.5 });
    assert.equal(await placeOf(pdf, 'anhang'), null);
    assert.equal(await placeOf(pdf, [99, { name: 'Fit' }]), null);
    assert.equal(await placeOf(pdf, null), null);
  });
});

test('a locked PDF asks again after a wrong password, a damaged one is refused', async () => {
  const { task, asked } = open('locked.pdf', ['summer', PASSWORD]);
  try {
    assert.match(await words(await task.promise, 1), /Vertrauliche Abrechnung/);
    assert.deepEqual(asked, [false, true]);
  } finally { await task.destroy(); }
  await assert.rejects(open('damaged.pdf').task.promise, { name: 'InvalidPDFException' });
});
