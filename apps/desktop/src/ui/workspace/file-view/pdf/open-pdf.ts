// Opens a PDF with pdf.js (24.12.2026): Android's WebView has no PDF viewer of its own, and a page inside another page has none on an
// iPhone either. pdf.js reads the file in a worker (pdf/worker.js beside index.html, scripts/pdf-files.mjs); the character maps, the
// stand-in fonts and the picture decoders come out of three packs, each loaded once and only when a PDF needs one.
// Owns: loading pdf.js, its worker and those packs. Never: runs a script a PDF brings (pdf.js's scripting is not in the app), or
// fetches anything a PDF names.

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { retrying } from '../../../blocks/mermaid.ts';
import { LEFT_OUT, SCAN_LIMITS, unpack } from './pages.ts';

const beside = (file: string): string => new URL(`pdf/${file}`, document.baseURI).href;

export const pdfJs = retrying(async () => {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  lib.GlobalWorkerOptions.workerSrc = beside('worker.js');
  return lib;
});

const pack = (file: string) => retrying(async () => {
  const answer = await fetch(beside(file));
  if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
  return unpack(new Uint8Array(await answer.arrayBuffer()));
});
const PACKS: Record<string, ReturnType<typeof pack>> = { cMapUrl: pack('cmaps.bin'), standardFontDataUrl: pack('fonts.bin'), wasmUrl: pack('wasm.bin') };

/** What pdf.js asks for a file of its own by kind and name. */
class PackedFiles {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const found = (await PACKS[kind]?.())?.get(filename);
    if (!found) throw new Error(`The PDF view has no ${filename}`);
    return found.slice(); // pdf.js gives the bytes away to its worker
  }
}

export interface OpeningPdf { ready: Promise<PDFDocumentProxy>; close(): void }

/**
 * Opens `bytes` (pdf.js takes them over). `ask` is called when the file wants a password, again with `wrong` after a wrong one;
 * `leftOut` each time a page it reads holds something it cannot draw.
 */
export function openPdf(bytes: Uint8Array<ArrayBuffer>, ask: (give: (password: string) => void, wrong: boolean) => void, leftOut: () => void): OpeningPdf {
  let closed = false;
  let close = () => {};
  const ready = pdfJs().then(async (lib) => {
    if (closed) throw new Error('closed');
    const worker = new lib.PDFWorker({ verbosity: lib.VerbosityLevel.WARNINGS }); // below that it would not say what it leaves out
    close = () => worker.destroy();
    await worker.promise;
    if (closed) throw new Error('closed');
    worker.port.addEventListener('message', ({ data }: MessageEvent) => { if (data === LEFT_OUT) leftOut(); });
    const own = beside('');
    const task = lib.getDocument({
      data: bytes, BinaryDataFactory: PackedFiles, useWorkerFetch: false, cMapUrl: own, standardFontDataUrl: own, wasmUrl: own,
      ...SCAN_LIMITS, worker, verbosity: lib.VerbosityLevel.ERRORS,
    });
    task.onPassword = (give: (password: string) => void, reason: number) => ask(give, reason === lib.PasswordResponses.INCORRECT_PASSWORD);
    close = () => { void task.destroy().finally(() => worker.destroy()); };
    return task.promise;
  });
  return { ready, close: () => { closed = true; close(); } };
}
