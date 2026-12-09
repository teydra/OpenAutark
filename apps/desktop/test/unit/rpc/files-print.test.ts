// 09.12.2026 (22.4.6): the file tab's Print. files.uploadPath with `pdf` stores the page at a path as the PDF that
// files.write prints of it (host.printPdf, the one print path), a file that is no page says so, and a PC that cannot
// print says so. The UI side (printPage, the Print button) stands in test/unit/ui/html-view.test.ts.
// Owns: these assertions only. Never: a window or a printer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileRef } from '../../../src/shared/model/system.ts';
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

test('uploadPath with pdf stores the printed page under its name; a letter\'s own title and print CSS go to the printer as they are', async (t) => {
  const printed: string[] = [];
  const f = setup(async (html) => { printed.push(html); return new TextEncoder().encode('%PDF-1.4 fake'); });
  t.after(f.cleanup);
  const page = '<!doctype html><html><head><title>Brief</title><style>@page { size: A4 }</style></head><body><p>Sehr geehrte Damen und Herren</p></body></html>';
  const file = path.join(f.dir, 'Brief an den Vermieter.html');
  writeFileSync(file, page);
  const ref = await f.owner.call<FileRef>('files.uploadPath', { path: file, pdf: true });
  assert.deepEqual(printed, [page], 'the page itself is printed – its print CSS applies');
  assert.equal(ref.name, 'Brief an den Vermieter.pdf');
  assert.equal(ref.mime, 'application/pdf');
  assert.equal((await f.owner.call<{ id: string }>('files.get', { id: ref.id })).id, ref.id);
  const plain = await f.owner.call<FileRef>('files.uploadPath', { path: file });
  assert.equal(plain.name, 'Brief an den Vermieter.html', 'without pdf the file is stored as it is');
});

test('uploadPath with pdf: no page, no printer – each says so', async (t) => {
  const f = setup(async () => new Uint8Array([1]));
  t.after(f.cleanup);
  const bin = path.join(f.dir, 'a.bin');
  writeFileSync(bin, Buffer.from([0x41, 0, 0x42]));
  assert.equal((await f.owner.request('files.uploadPath', { path: bin, pdf: true })).error?.code, 'conflict');
  const headless = setup();
  t.after(headless.cleanup);
  const page = path.join(headless.dir, 'a.html');
  writeFileSync(page, '<p>x</p>');
  assert.equal((await headless.owner.request('files.uploadPath', { path: page, pdf: true })).error?.code, 'unavailable');
});
