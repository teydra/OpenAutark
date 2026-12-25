// Puts what the PDF view reads beside the interface (app/ui/pdf, 24.12.2026): pdf.js's worker, and its character maps, stand-in fonts
// and picture decoders as three packs. As single files they would be 180 more in the APK, in the phone's list of interface files
// (scripts/ui-list.mjs) and in the service worker's way; most PDFs need none of them.
// Owns: which files of pdfjs-dist go along, the pack's layout (src/ui/workspace/file-view/pdf/pages.ts unpack reads it), their licences.
// Never: changes a file of pdf.js, but for the one place in WORKER_CONTENTS.

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PACKS = {
  'cmaps.bin': { folder: 'cmaps', takes: (name) => name.endsWith('.bcmap') },
  'fonts.bin': { folder: 'standard_fonts', takes: (name) => /\.(pfb|ttf)$/.test(name) },
  // quickjs runs the scripts inside a PDF: left out on purpose. qcms (printers' colour profiles) only works when the worker fetches
  // files itself, which it does not here (open-pdf.ts); without it pdf.js takes the plain colours
  'wasm.bin': { folder: 'wasm', takes: (name) => ['openjpeg.wasm', 'jbig2.wasm'].includes(name) },
};

/**
 * Runs in the worker before pdf.js. pdf.js draws a page without what it cannot read (a damaged scan, letters without their font) and
 * only writes that into its log, so the worker passes it on: the view (open-pdf.ts, LEFT_OUT) tells the person that something is missing.
 * The words are those of the pinned version; pdf.test.ts and pdf-damaged.test.ts read broken files with it.
 */
export const WORKER_START = `/* Autark's own first lines, and one changed place below ("Page contents are missing"): scripts/pdf-files.mjs */
if (typeof document === 'undefined') console.warn = (said) => {
  if (/Image exceeded maximum|Image dimensions are missing|Unable to decode (inline )?image|getOperatorList - ignoring (XObject|errors|annotation data)|loadFont - (translateFont|preEvaluateFont) failed|Invalid stream:|getContentStream - ignoring sub-stream|Page contents are missing/.test(said)) postMessage('left out');
};
`;

/**
 * Where pdf.js reads a page's contents. It skips each one that is not there (a hole in the file, a damaged object) without a word, so
 * the page is empty, or half of it is: here it says so. It would log "Indexing all PDF objects", but whole files with a careless index do too.
 */
const WORKER_CONTENTS = [
  'get content(){return this.pageDict.getArray("Contents")}',
  'get content(){const read=this.pageDict.getArray("Contents");if(this.pageDict.getRaw("Contents")!=null&&[read].flat().some(one=>!one?.getBytes))console.warn("Page contents are missing");return read}',
];

/** pdf.js's worker as the PDF view runs it. */
export function workerFrom(source) {
  const [from, to] = WORKER_CONTENTS;
  if (source.split(from).length !== 2) throw new Error("pdf.js reads a page's contents in another way now: look at WORKER_CONTENTS in scripts/pdf-files.mjs");
  return WORKER_START + source.replace(from, () => to);
}

/** One pack: the list's length, the list as JSON [[name, length], …], the files. */
export function packed(files) {
  const list = Buffer.from(JSON.stringify(files.map(({ name, bytes }) => [name, bytes.length])), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(list.length);
  return Buffer.concat([head, list, ...files.map(({ bytes }) => bytes)]);
}

/** Writes the PDF view's files into `target`; `modules` is node_modules. */
export async function pdfFiles(modules, target) {
  const from = path.join(modules, 'pdfjs-dist');
  await mkdir(target, { recursive: true });
  const worker = await readFile(path.join(from, 'legacy', 'build', 'pdf.worker.min.mjs'), 'utf8');
  await writeFile(path.join(target, 'worker.js'), workerFrom(worker)); // .js: every server of the interface knows its type
  const licences = [['pdf.js', path.join(from, 'LICENSE')]];
  for (const [pack, { folder, takes }] of Object.entries(PACKS)) {
    const names = (await readdir(path.join(from, folder))).sort();
    const files = await Promise.all(names.filter(takes).map(async (name) => ({ name, bytes: await readFile(path.join(from, folder, name)) })));
    if (!files.length) throw new Error(`pdfjs-dist/${folder} holds none of the files ${pack} is made of`);
    await writeFile(path.join(target, pack), packed(files));
    licences.push(...names.filter((name) => name.startsWith('LICENSE')).map((name) => [`pdf.js ${folder}/${name}`, path.join(from, folder, name)]));
  }
  const texts = await Promise.all(licences.map(async ([name, file]) => `${'='.repeat(80)}\n${name}\n\n${(await readFile(file, 'utf8')).replaceAll('\r', '').trim()}\n`));
  await writeFile(path.join(target, 'LICENSES.txt'), texts.join('\n'));
}
