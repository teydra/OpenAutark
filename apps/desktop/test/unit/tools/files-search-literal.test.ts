// files.search (tools/builtin/files-search.ts), round 54 F and G: inside files a query is taken literally, spaces
// included, and only UTF-8 is read as text (files.read's rule) – other bytes are never quoted garbled or called a miss.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { searchTool } from '../../../src/runtime/tools/builtin/files-search.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

function world() {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'wf-files-literal-'));
  const put = (rel: string, body: string | Buffer) => { const file = path.join(workspace, rel); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, body); };
  const tool = searchTool({ resolve: async (_ctx, given) => path.resolve(workspace, given ?? '.'), home: () => '' });
  const ctx = { services: { paths: { workspace }, secrets: { redact: (value: string) => value } }, signal: new AbortController().signal } as never;
  const run = async (args: Record<string, unknown>) => {
    const out = await tool.run(args as never, ctx) as ToolOutput;
    return { error: out.isError === true, lines: out.content.map((part) => ('text' in part ? part.text : '')).join('').split('\n') };
  };
  return { put, run, cleanup: () => rmSync(workspace, { recursive: true, force: true }) };
}

// A Windows-1252 price list: the euro sign is the single byte 0x80.
const PRICES = Buffer.from('Preis 5 \x80\n', 'latin1');

test('a named file that is not UTF-8 is called that, never quoted garbled or called a miss', async () => {
  const w = world();
  try {
    w.put('prices.txt', PRICES);
    for (const query of ['Preis', '€']) {
      const { error, lines } = await w.run({ query, path: 'prices.txt', content: true });
      assert.equal(error, true, lines.join('\n'));
      assert.match(lines.join('\n'), /^prices\.txt is not UTF-8 text .*not searched/);
    }
    // UTF-16 (what Windows PowerShell 5 writes) is full of NULs – still text, so not a silent miss either.
    w.put('utf16.txt', Buffer.from('\uFEFFPreis 5 €\n', 'utf16le'));
    assert.equal((await w.run({ query: 'Preis', path: 'utf16.txt', content: true })).error, true);
  } finally { w.cleanup(); }
});

test('a folder search counts the files it could not read as text', async () => {
  const w = world();
  try {
    w.put('list/prices.txt', PRICES);
    w.put('list/utf8.txt', 'Preis 6 €\n');
    w.put('list/image.bin', Buffer.from([0x50, 0, 0x80])); // binary (a NUL byte): skipped as before, not counted
    const hit = (await w.run({ query: '€', path: 'list', content: true })).lines;
    assert.deepEqual(hit.slice(0, 2), ['1 hit shown for "€" inside files below list:', 'list/utf8.txt:1: Preis 6 €']);
    assert.match(hit.at(-1)!, / 1 file is not UTF-8 text and was not searched\.$/, hit.join('\n'));
    w.put('list/more.txt', PRICES);
    const miss = (await w.run({ query: 'Rabatt', path: 'list', content: true })).lines;
    assert.match(miss.at(-1)!, / 2 files are not UTF-8 text and were not searched\.$/, miss.join('\n'));
    const names = (await w.run({ query: 'prices', path: 'list' })).lines;
    assert.ok(!names.join('\n').includes('UTF-8'), 'a name search reads no file');
  } finally { w.cleanup(); }
});

test('inside files the query is literal, spaces included – in a folder and in one file', async () => {
  const w = world();
  try {
    w.put('pay/invoices.txt', 'A unpaid 10\nB paid 20\n');
    for (const target of ['pay', 'pay/invoices.txt']) {
      const { lines } = await w.run({ query: ' paid ', path: target, content: true });
      assert.equal(lines[1], 'pay/invoices.txt:2: B paid 20', lines.join('\n'));
      assert.ok(!lines.join('\n').includes('unpaid'), lines.join('\n'));
    }
    const names = (await w.run({ query: ' invoices ', path: 'pay' })).lines;
    assert.equal(names[1], 'pay/invoices.txt', 'a name is still looked up without the outer spaces');
    assert.equal((await w.run({ query: '   ', path: 'pay', content: true })).error, true, 'blank is nothing to search for');
  } finally { w.cleanup(); }
});
