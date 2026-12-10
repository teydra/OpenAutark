// 09.12.2026 (22.4.6): Print of a page, for a chat attachment and a file at a path alike. files.print stores the PDF that
// files.write prints of a stored HTML page (host.printPdf, the one print path); a file that is no page, a too large one,
// a PC that cannot print and a phone over plain http say so. The UI side stands in test/unit/ui/html-view.test.ts.
// Owns: these assertions only. Never: a window or a printer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileRef } from '../../../src/shared/model/system.ts';
import { TEXT_MAX_BYTES } from '../../../src/runtime/rpc/handlers/files-path.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/files-path.ts';
import { OWNER, S1_MODULES, TestClient, rpcFixture } from './s1-helpers.ts';

function setup(printPdf?: (html: string) => Promise<Uint8Array>) {
  const table = new HandlerTable();
  for (const add of [...S1_MODULES, register]) add(table);
  const fixture = rpcFixture({ table });
  Object.assign(fixture.services.host, { printPdf });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-files-print-'));
  return { ...fixture, dir, owner: new TestClient(fixture.server, OWNER), cleanup: () => { fixture.cleanup(); rmSync(dir, { recursive: true, force: true }); } };
}

const PAGE = '<!doctype html><html><head><title>Brief</title><style>@page { size: A4 }</style></head><body><p>Sehr geehrte Damen und Herren</p></body></html>';
const upload = (f: ReturnType<typeof setup>, name: string, data: string | Buffer, mime?: string) =>
  f.owner.call<FileRef>('files.upload', { name, ...(mime ? { mime } : {}), dataBase64: Buffer.from(data).toString('base64') });

test('files.print stores the printed page under its name: a chat attachment by its id, a file at a path stored first; its own title and print CSS go to the printer as they are', async (t) => {
  const printed: string[] = [];
  const f = setup(async (html) => { printed.push(html); return new TextEncoder().encode(`%PDF-1.4 fake ${printed.length}`); });
  t.after(f.cleanup);
  const attachment = await upload(f, 'Brief an den Vermieter.html', PAGE, 'text/html');
  const ref = await f.owner.call<FileRef>('files.print', { id: attachment.id });
  assert.deepEqual(printed, [PAGE], 'the page itself is printed – its print CSS applies');
  assert.equal(ref.name, 'Brief an den Vermieter.pdf');
  assert.equal(ref.mime, 'application/pdf');
  assert.equal((await f.owner.call<{ id: string }>('files.get', { id: ref.id })).id, ref.id);
  // a file at a path: the same route – stored by files.uploadPath, printed by id
  const file = path.join(f.dir, 'Brief.htm');
  writeFileSync(file, PAGE.replace('Damen', 'Frau'));
  const stored = await f.owner.call<FileRef>('files.uploadPath', { path: file });
  assert.equal(stored.name, 'Brief.htm', 'uploadPath stores the file as it is');
  assert.equal((await f.owner.call<FileRef>('files.print', { id: stored.id })).name, 'Brief.pdf');
  assert.equal(printed.length, 2);
});

test('files.print: an .html file is HTML by its type, also as a fragment without doctype or <html> – never read as Markdown', async (t) => {
  const printed: string[] = [];
  const f = setup(async (html) => { printed.push(html); return new TextEncoder().encode('%PDF-1.4 fake'); });
  t.after(f.cleanup);
  const fragment = '<h1>Brief</h1>\n\n    <p>eingerückt</p>\n\nZwei **Sterne** bleiben.';
  const stored = await upload(f, 'Brief.html', fragment, 'text/html');
  await f.owner.call<FileRef>('files.print', { id: stored.id });
  assert.ok(printed[0]!.includes(`<body>${fragment}</body>`), 'the fragment goes into the page as it is');
  assert.match(printed[0]!, /^<!doctype html><html><head><meta charset="utf-8"><title>Brief<\/title><style>@page \{ size: A4/);
});

test('files.print: a file that is no page, a page too large, no printer and a stranger\'s id – each says so', async (t) => {
  const f = setup(async () => new Uint8Array([1]));
  t.after(f.cleanup);
  const bin = await upload(f, 'a.bin', Buffer.from([0x41, 0, 0x42]));
  assert.equal((await f.owner.request('files.print', { id: bin.id })).error?.code, 'conflict');
  const big = await upload(f, 'big.html', 'x'.repeat(TEXT_MAX_BYTES + 1), 'text/html');
  assert.equal((await f.owner.request('files.print', { id: big.id })).error?.code, 'bad_request');
  assert.equal((await f.owner.request('files.print', { id: 'f'.repeat(64) })).error?.code, 'not_found');
  assert.equal((await f.owner.request('files.print', { id: 'nope' })).error?.code, 'bad_request');
  const headless = setup();
  t.after(headless.cleanup);
  const page = await upload(headless, 'a.html', '<p>x</p>', 'text/html');
  assert.equal((await headless.owner.request('files.print', { id: page.id })).error?.code, 'unavailable');
});
