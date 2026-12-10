// 08.12.2026: the print job behind a .pdf written as text (main/print-pdf.ts, host op 'pdf.print'): a window with script
// off that serves only the page being printed, one fresh window per job, closed after it; a page that never loads ends in
// a timeout; the bridge and host services check the op.
// Owns: these assertions only. Never: opens an Electron window (fakes).

import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { electronAnalyzerWindows, type ElectronAnalyzerDeps } from '../../../src/main/media-analyzer-window.ts';
import { HostServices, type HostServicesDeps } from '../../../src/main/host-services.ts';
import { PRINT_ORIGIN, PdfPrinter } from '../../../src/main/print-pdf.ts';
import type { HiddenWindow, Serve } from '../../../src/main/hidden-jobs.ts';
import { HTML_PAGE_CSP } from '../../../src/shared/files/html-page.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { HostBridgeClient, createElectronHost } from '../../../src/runtime/host-electron.ts';
import { PDF_LIMITS, parseRuntimeMessage, type HostRequest } from '../../../src/shared/api/host-bridge.ts';

function printer(load?: (serve: Serve, url: string) => Promise<void>) {
  const log: string[] = [];
  const timers: Array<() => void> = [];
  const made = new PdfPrinter({
    setTimer: (fn: () => void) => { timers.push(fn); return fn; }, clearTimer: () => undefined,
    open: (serve): HiddenWindow => {
      let page = '';
      log.push('open');
      return {
        load: load ? (url) => load(serve, url) : async (url) => {
          const answer = await serve(new Request(url));
          assert.equal(answer.headers.get('Content-Security-Policy'), HTML_PAGE_CSP);
          assert.equal(answer.headers.get('X-DNS-Prefetch-Control'), 'off', 'the page may name a host, the engine is asked not to resolve it ahead');
          assert.equal((await serve(new Request(`${PRINT_ORIGIN}/job/999`))).status, 404, 'only the running job');
          page = await answer.text();
        },
        pdf: async () => new TextEncoder().encode(`%PDF-of ${page}`),
        onGone: () => undefined,
        destroy: () => { log.push('destroy'); },
      };
    },
  });
  return { made, log, timers };
}

test('print: the page is served to its own window, which is closed after the job; two jobs get two windows', async () => {
  const { made, log } = printer();
  const [one, two] = await Promise.all([made.print('<p>one</p>'), made.print('<p>two</p>')]);
  assert.equal(new TextDecoder().decode(one), '%PDF-of <p>one</p>');
  assert.equal(new TextDecoder().decode(two), '%PDF-of <p>two</p>');
  assert.deepEqual(log, ['open', 'destroy', 'open', 'destroy']);
  assert.match(HTML_PAGE_CSP, /^default-src 'none'; /, 'no script, nothing loaded');
});

test('print: <link> and <iframe> reach the window as inert <meta>, whatever their spelling; a link to click stays', async () => {
  const { made } = printer();
  const page = '<LINK\nrel="dns-prefetch" href="//h.invalid"><link/rel=preconnect href="//h.invalid"><IFRAME srcdoc="&lt;link>"></iframe><a href="http://h.invalid/x">Beleg</a>';
  const served = new TextDecoder().decode(await made.print(page));
  assert.doesNotMatch(served, /<(link|iframe)[\s/>]/i);
  assert.match(served, /<a href="http:\/\/h\.invalid\/x">Beleg<\/a>/);
});

test('print: a page that never loads ends in a timeout and its window goes', async () => {
  const { made, log, timers } = printer(() => new Promise<void>(() => undefined));
  const job = made.print('<p>stuck</p>');
  while (!timers.length) await new Promise((resolve) => setImmediate(resolve));
  timers[0]!();
  await assert.rejects(job, /took too long/);
  assert.deepEqual(log, ['open', 'destroy']);
});

test('print window: script off, sandboxed, no node – and A4 unless the page says otherwise', async () => {
  let options: { webPreferences?: Record<string, unknown> } = {};
  let printed: unknown;
  const contents = { setAudioMuted: () => undefined, on: () => undefined, setWindowOpenHandler: () => undefined, printToPDF: async (given: unknown) => { printed = given; return Buffer.from('%PDF-'); } };
  const session = { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, setDevicePermissionHandler: () => undefined, webRequest: { onBeforeRequest: () => undefined }, protocol: { handle: () => undefined } };
  class FakeWindow {
    webContents = contents;
    constructor(given: typeof options) { options = given; }
    on() { return this; }
    isDestroyed() { return false; }
    destroy() { /* gone */ }
  }
  const open = electronAnalyzerWindows({ BrowserWindow: FakeWindow, fromPartition: () => session } as unknown as ElectronAnalyzerDeps, { partition: 'wf-print', origin: PRINT_ORIGIN, javascript: false });
  const window = open(async () => new Response(''));
  const prefs = options.webPreferences!;
  assert.deepEqual([prefs.javascript, prefs.sandbox, prefs.nodeIntegration, prefs.preload], [false, true, false, undefined]);
  await window.pdf!();
  assert.deepEqual(printed, { pageSize: 'A4', preferCSSPageSize: true, printBackground: true });
});

test('pdf.print crosses the host bridge: the runtime asks, main prints the HTML and answers bytes', async () => {
  const sent: HostRequest[] = [];
  const bridge = new HostBridgeClient({ postMessage: (message) => { sent.push(message as HostRequest); } });
  const host = createElectronHost(bridge, { version: '1', packaged: false, resourcesDir: '', dataDir: '', executable: '' });
  const asked = host.printPdf!('<p>x</p>');
  assert.deepEqual(parseRuntimeMessage(sent[0]), { id: sent[0]!.id, type: 'host', op: 'pdf.print', args: { html: '<p>x</p>' } });
  const main = new HostServices({ pdf: async (html: string) => new TextEncoder().encode(`%PDF-${html}`) } as unknown as HostServicesDeps);
  bridge.resolve({ id: sent[0]!.id, type: 'host-result', ok: true, result: await main.handle(sent[0]!) });
  assert.equal(new TextDecoder().decode(await asked), '%PDF-<p>x</p>');
  await assert.rejects(main.handle({ id: 2, type: 'host', op: 'pdf.print', args: { html: 7 } } as unknown as HostRequest), /Invalid html/);
  await assert.rejects(new HostServices({} as HostServicesDeps).handle(sent[0]!), /PDFs are not available/);
});

test('pdf.print: a PDF over the limit is refused with a clear error before it crosses the bridge; one at the limit goes', async () => {
  const main = (bytes: number) => new HostServices({ pdf: async () => new Uint8Array(bytes) } as unknown as HostServicesDeps);
  const ask = { id: 1, type: 'host', op: 'pdf.print', args: { html: '<p>x</p>' } } as HostRequest;
  assert.equal(PDF_LIMITS.bytes, 50_000_000);
  await assert.rejects(main(PDF_LIMITS.bytes + 1).handle(ask), /The PDF is too large \(51 MB; the limit is 50 MB\)\. Use fewer or smaller pictures/);
  assert.equal(((await main(PDF_LIMITS.bytes).handle(ask)) as { data: Uint8Array }).data.length, PDF_LIMITS.bytes);
});

test('files.write to a .pdf path runs through the printer: a real PDF with its pages is on disk', async (t) => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wf-print-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  let page = '';
  const made = new PdfPrinter({
    setTimer: () => 0, clearTimer: () => undefined,
    open: (serve): HiddenWindow => ({
      load: async (url) => { page = await (await serve(new Request(url))).text(); },
      pdf: async () => new TextEncoder().encode('%PDF-1.4\n<< /Type /Pages >>\n<< /Type /Page >>\n<< /Type /Page >>'),
      onGone: () => undefined, destroy: () => undefined,
    }),
  });
  const tool = fileTools().find((entry) => entry.name === 'files.write')!;
  const ctx = { services: { paths: { workspace }, host: { printPdf: (html: string) => made.print(html) } } } as never;
  const out = await tool.run({ path: 'Brief.pdf', content: 'Sehr geehrter Herr Huber,\n\nanbei die Rechnung.' } as never, ctx) as { content: Array<{ text: string }> };
  const bytes = readFileSync(path.join(workspace, 'Brief.pdf'));
  assert.equal(bytes.subarray(0, 5).toString('latin1'), '%PDF-', 'a PDF, not the text');
  assert.equal(JSON.parse(out.content[0]!.text).pages, 2);
  assert.match(page, /<title>Brief<\/title>[\s\S]*<p>Sehr geehrter Herr Huber,<\/p>/, 'the window printed the page set from the Markdown');
});
