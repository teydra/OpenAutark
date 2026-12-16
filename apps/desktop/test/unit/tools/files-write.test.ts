// B-080 wave 3 (live 09.11.2026: a receipt screenshot and a 40 kB JSON could not leave a Codex exec script – the only way
// out was the command line, which ends at 32,767 characters: os error 206): files.write (tools/builtin/files.ts) writes
// text as UTF-8 and, with base64: true, bytes – content as plain base64 or a whole data: URL – appended or not, of any
// size up to its schema's bound, since the content travels as an argument. 08.12.2026: a .pdf given as text (Markdown or a
// whole HTML page) is printed by the app (host.printPdf), so a letter is one call.
// Owns: these assertions only. Never: writes outside its temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

/** A 1×1 PNG. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201d6b2a2a10000000049454e44ae426082', 'hex');

function world(t: { after(fn: () => void): void }) {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wf-files-write-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const tool = fileTools().find((entry) => entry.name === 'files.write')!;
  const ctx = { services: { paths: { workspace } }, agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined } as never;
  const write = async (args: Record<string, unknown>) => {
    const out = await tool.run(args as never, ctx) as ToolOutput;
    assert.notEqual(out.isError, true, JSON.stringify(out));
    const part = out.content[0];
    return JSON.parse(part.type === 'text' ? part.text : '{}') as { ok: boolean; path: string; bytes: number };
  };
  return { workspace, tool, write };
}

test('files.write: a whole data:image/png URL is written as the exact PNG bytes; bytes is the decoded length', async (t) => {
  const w = world(t);
  const result = await w.write({ path: 'shots/receipt.png', content: `data:image/png;base64,${PNG.toString('base64')}`, base64: true });
  const file = path.join(w.workspace, 'shots', 'receipt.png');
  assert.deepEqual(result, { ok: true, path: file, bytes: PNG.length });
  const written = readFileSync(file);
  assert.deepEqual([...written.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'the PNG signature');
  assert.ok(written.equals(PNG));
});

test('files.write: plain base64 is written as bytes the same way', async (t) => {
  const w = world(t);
  const result = await w.write({ path: 'a.png', content: PNG.toString('base64'), base64: true });
  assert.equal(result.bytes, PNG.length);
  assert.ok(readFileSync(path.join(w.workspace, 'a.png')).equals(PNG));
});

test('files.write: text without base64 stays UTF-8', async (t) => {
  const w = world(t);
  const result = await w.write({ path: 'note.md', content: 'Grüße – ß\n' });
  assert.equal(result.bytes, Buffer.byteLength('Grüße – ß\n'));
  assert.equal(readFileSync(path.join(w.workspace, 'note.md'), 'utf8'), 'Grüße – ß\n');
});

test('files.write: append with base64 appends bytes', async (t) => {
  const w = world(t);
  await w.write({ path: 'bin.dat', content: Buffer.from([1, 2, 3]).toString('base64'), base64: true });
  const result = await w.write({ path: 'bin.dat', content: `data:application/octet-stream;base64,${Buffer.from([0xff, 0x00]).toString('base64')}`, base64: true, append: true });
  assert.equal(result.bytes, 2);
  assert.deepEqual([...readFileSync(path.join(w.workspace, 'bin.dat'))], [1, 2, 3, 0xff, 0x00]);
});

test('files.write: 1 MB of base64 – far past a command line\'s 32,767 characters – is written whole', async (t) => {
  const w = world(t);
  const bytes = Buffer.alloc(768 * 1024);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
  const content = bytes.toString('base64');
  assert.ok(content.length >= 1024 * 1024);
  const result = await w.write({ path: 'big/blob.bin', content, base64: true });
  assert.equal(result.bytes, bytes.length);
  assert.ok(readFileSync(path.join(w.workspace, 'big', 'blob.bin')).equals(bytes));
});

test('files.write: reachable for every engine (no engine audience), base64 in its schema, content up to 20,000,000 characters', (t) => {
  const w = world(t);
  const tool = w.tool as unknown as { audience?: string; inputSchema: { properties: Record<string, { type: string; maxLength?: number }> }; description: string };
  assert.equal(tool.audience, undefined);
  assert.equal(tool.inputSchema.properties.base64.type, 'boolean');
  assert.equal(tool.inputSchema.properties.content.maxLength, 20_000_000);
  assert.ok(tool.description.startsWith('Creates, overwrites or appends to a file anywhere on this PC, as text or bytes.'), tool.description);
  assert.doesNotMatch(tool.description, /\b(you|must|never|only if|allowed)\b/i, 'first person, facts');
});

/** files.write on a host that prints (`prints: false`: headless, no printPdf). */
function printing(t: { after(fn: () => void): void }, prints = true) {
  const w = world(t);
  const pages: string[] = [];
  const host = prints ? { printPdf: async (html: string) => { pages.push(html); return Buffer.from('%PDF-1.4\n<< /Type /Pages >>\n<< /Type /Page >>\n<< /Type /Page >>'); } } : {};
  const ctx = { services: { paths: { workspace: w.workspace }, host } } as never;
  const call = async (args: Record<string, unknown>) => {
    const out = await w.tool.run(args as never, ctx) as ToolOutput;
    const part = out.content[0];
    return { failed: out.isError === true, text: part.type === 'text' ? part.text : '' };
  };
  return { ...w, pages, call };
}

test('files.write: Markdown to a .pdf path is printed – line breaks kept, the file name as title, the pages counted', async (t) => {
  const w = printing(t);
  const out = await w.call({ path: 'letters/Antrag.PDF', content: 'Max Muster\nHauptstraße 1\n\nSehr geehrte Damen und Herren,' });
  assert.equal(out.failed, false, out.text);
  const file = path.join(w.workspace, 'letters', 'Antrag.PDF');
  const bytes = readFileSync(file);
  assert.ok(bytes.toString('latin1').startsWith('%PDF-'), 'the PDF, not the text');
  assert.deepEqual(JSON.parse(out.text), { ok: true, path: file, bytes: bytes.length, pages: 2 });
  assert.equal(w.pages.length, 1);
  assert.match(w.pages[0]!, /^<!doctype html><html><head><meta charset="utf-8"><title>Antrag<\/title><style>@page \{ size: A4;/);
  assert.match(w.pages[0]!, /<p>Max Muster<br>Hauptstraße 1<\/p>/, 'an address stays two lines');
});

test('files.write: a whole HTML page to a .pdf path is printed as it is (a title added where it has none)', async (t) => {
  const w = printing(t);
  const html = '<!DOCTYPE html>\n<html lang="de"><head><style>@page { margin: 30mm }</style></head><body><p>Grüße</p></body></html>';
  await w.call({ path: 'brief.pdf', content: html });
  assert.equal(w.pages[0], html.replace('<head>', '<head><title>brief</title>'));
  const titled = '<html><head><title>Mine</title></head><body>x</body></html>';
  await w.call({ path: 'b.pdf', content: titled });
  assert.equal(w.pages[1], titled);
});

test('files.write: PDF source, bytes and other paths are written as given; a PDF is not appended to', async (t) => {
  const w = printing(t);
  await w.call({ path: 'raw.pdf', content: '%PDF-1.4 by hand' });
  await w.call({ path: 'bytes.pdf', content: Buffer.from('%PDF-bytes').toString('base64'), base64: true });
  await w.call({ path: 'note.md', content: '# not a pdf' });
  assert.equal(w.pages.length, 0);
  assert.equal(readFileSync(path.join(w.workspace, 'raw.pdf'), 'utf8'), '%PDF-1.4 by hand');
  const out = await w.call({ path: 'raw.pdf', content: 'more', append: true });
  assert.equal(out.failed, true);
  assert.match(out.text, /cannot be appended to/);
  assert.equal(readFileSync(path.join(w.workspace, 'raw.pdf'), 'utf8'), '%PDF-1.4 by hand');
});

test('files.write: without the app window it says so and writes nothing – never Markdown under a .pdf name', async (t) => {
  const w = printing(t, false);
  const out = await w.call({ path: 'out/letter.pdf', content: 'Dear Sir' });
  assert.equal(out.failed, true);
  assert.match(out.text, /No PDF was written: this Autark runs without its window/);
  assert.equal(existsSync(path.join(w.workspace, 'out')), false);
});

test('files.write: base64 that is cut off or holds other characters is refused before anything is written', async (t) => {
  const w = world(t);
  const file = path.join(w.workspace, 'deliverable.txt');
  writeFileSync(file, 'original');
  for (const content of ['SGVsb...', 'SGVsb', 'SGVsbG=', 'SGVsbG8==', 'SGU=bGxv', 'data:text/plain;base64']) {
    for (const append of [false, true]) {
      const out = await w.tool.run({ path: 'deliverable.txt', content, base64: true, append } as never, { services: { paths: { workspace: w.workspace } } } as never) as ToolOutput;
      assert.deepEqual([out.isError === true, readFileSync(file, 'utf8')], [true, 'original'], JSON.stringify({ content, append }));
    }
  }
  await w.tool.run({ path: 'new/x.bin', content: 'SGVsb...', base64: true } as never, { services: { paths: { workspace: w.workspace } } } as never);
  assert.equal(existsSync(path.join(w.workspace, 'new')), false);
});

test('files.write: unpadded, URL-safe and line-wrapped base64 are written as before', async (t) => {
  const w = world(t);
  for (const [content, bytes] of [['SGVsbG8=', 'Hello'], ['SGVsbG8', 'Hello'], ['SGVs\r\nbG8=\n', 'Hello'], ['data:text/plain;base64,SGVsbA==', 'Hell'], ['-__-', '\xfb\xff\xfe'], ['', '']] as const) {
    await w.write({ path: 'v.bin', content, base64: true });
    assert.equal(readFileSync(path.join(w.workspace, 'v.bin'), 'latin1'), bytes, content);
  }
});
