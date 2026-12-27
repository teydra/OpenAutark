// A PDF that lost a part (24.12.2026): the view says so, and says nothing over a whole one. pdf.js draws such a page empty, or half of
// it, as if that were all. A file of its own: it runs the worker as scripts/pdf-files.mjs builds it, and pdf.js loads only one per process.
// Owns: these assertions only. Never: needs a window or a canvas.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getDocument, PDFWorker, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { workerFrom } from '../../../../scripts/pdf-files.mjs';
import { brokenOff, LEFT_OUT } from '../../../../src/ui/workspace/file-view/pdf/pages.ts';
import { CUT, files as damagedFiles, WHOLE } from './pdf-damaged-files.ts';
import { files as samples } from './pdf-samples-files.ts';

const modules = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../node_modules/pdfjs-dist');
const inside = (folder: string) => `${path.join(modules, folder).replaceAll('\\', '/')}/`;
const made = damagedFiles();
const bytesOf = (name: string) => made.find((file) => file.name === name)!.bytes;
const said: unknown[] = [];
const { warn } = console;
let folder = '';

before(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'pdf-damaged-'));
  const worker = path.join(folder, 'worker.mjs');
  await writeFile(worker, workerFrom(await readFile(path.join(modules, 'legacy/build/pdf.worker.min.mjs'), 'utf8')));
  Object.assign(globalThis, { postMessage: (message: unknown) => said.push(message) }); // the page's end of the worker
  Object.assign(globalThis, { pdfjsWorker: await import(pathToFileURL(worker).href) }); // without a browser pdf.js takes it from here
});
after(async () => { console.warn = warn; await rm(folder, { recursive: true, force: true }); });

/** What the worker said while every page was read, and the words of each page. */
async function read(bytes: Uint8Array): Promise<{ said: unknown[]; pages: string[] }> {
  said.length = 0;
  const worker = new PDFWorker({ verbosity: VerbosityLevel.WARNINGS });
  const task = getDocument({ data: new Uint8Array(bytes), worker, cMapUrl: inside('cmaps'), standardFontDataUrl: inside('standard_fonts'), wasmUrl: inside('wasm') });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      await page.getOperatorList();
      pages.push((await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' ').trim());
    }
    return { said: [...new Set(said)], pages };
  } finally { await task.destroy(); worker.destroy(); }
}

test('a whole PDF gets no notice, also with a careless index', async () => {
  for (const name of WHOLE) {
    assert.equal(brokenOff(bytesOf(name)), false, name);
    assert.deepEqual((await read(bytesOf(name))).said, [], name);
  }
  assert.deepEqual((await read(bytesOf('careless index.pdf'))).pages, ['Seite eins', 'Die obere Haelfte Die untere Haelfte']);
  for (const { name, bytes } of samples()) {
    if (name === 'locked.pdf' || name === 'damaged.pdf') continue; // one asks for its password, one never opens
    assert.equal(brokenOff(bytes), false, name);
    if (name !== 'broken parts.pdf') assert.deepEqual((await read(bytes)).said, [], name);
  }
});

test('a PDF that broke off is known by its end, however much of it opens', async () => {
  for (const name of CUT) assert.equal(brokenOff(bytesOf(name)), true, name);
  assert.deepEqual((await read(bytesOf('cut before the contents.pdf'))).pages, ['Seite eins', '']);
  assert.deepEqual((await read(bytesOf('cut in the middle.pdf'))).pages, ['Seite eins', 'Die obere Haelfte']);
  const whole = bytesOf('careless index.pdf');
  const followedBy = (words: string) => new Uint8Array(Buffer.concat([whole, Buffer.from(words)]));
  assert.equal(brokenOff(followedBy('<html><object>startx</object></html>')), false); // what a careless server puts behind it
  assert.equal(brokenOff(followedBy('5 0 obj\n<< /Type /Page')), true); // a later change of the file, cut short
  assert.equal(brokenOff(followedBy('5 0 obj\n<< >>\nendobj\nstartxref\n0\n%%EOF\n')), false); // the same one, whole
  assert.equal(brokenOff(new Uint8Array(Buffer.concat([bytesOf('cut in the middle.pdf'), Buffer.alloc(5000)]))), true); // room kept for the rest
  assert.equal(brokenOff(new Uint8Array()), true);
});

/** The words the second page still shows; only the worker can know that there were more. */
const LOST = {
  'damaged contents.pdf': '', 'contents are missing.pdf': '', 'a damaged piece.pdf': 'Die obere Haelfte', 'a piece is missing.pdf': 'Die obere Haelfte',
  'a piece breaks inside.pdf': 'Die obere Haelfte', 'a damaged stamp.pdf': 'Die obere Haelfte', 'a stamp breaks inside.pdf': 'Die obere Haelfte',
};
for (const [name, second] of Object.entries(LOST)) {
  test(`${name}: the worker says that something is missing`, async () => {
    assert.equal(brokenOff(bytesOf(name)), false);
    assert.deepEqual(await read(bytesOf(name)), { said: [LEFT_OUT], pages: ['Seite eins', second] });
  });
}

test('a pdf.js that reads the contents in another way stops the build', () => {
  assert.throws(() => workerFrom('get content(){return null}'), /WORKER_CONTENTS/);
});
