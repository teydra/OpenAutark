// R78 I+J: two downloads of one name in one millisecond keep separate files, and a long name keeps its extension.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { saveDownload } from '../../../src/runtime/browser/downloads.ts';

const log = { warn: () => {} } as never;
const fake = (name: string, data: string) => ({ suggestedFilename: () => name, saveAs: async (file: string) => writeFileSync(file, data) }) as never;

async function withDir(run: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-r78-5-'));
  const now = Date.now;
  Date.now = () => 1800000000000;
  try {
    await run(dir);
  } finally {
    Date.now = now;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('I: two same-name downloads in one millisecond are two files', async () => {
  await withDir(async (dir) => {
    const [a, b] = await Promise.all([saveDownload(dir, 'demo', fake('report.pdf', 'one'), log), saveDownload(dir, 'demo', fake('report.pdf', 'two'), log)]);
    assert.ok(a && b);
    assert.notEqual(a, b);
    assert.deepEqual([readFileSync(path.join(dir, a), 'utf8'), readFileSync(path.join(dir, b), 'utf8')], ['one', 'two']);
    assert.ok(a.startsWith(path.join('downloads', 'demo') + path.sep) && a.endsWith('-report.pdf'));
  });
});

test('J: a long name keeps its extension and stays within 120 characters', async () => {
  await withDir(async (dir) => {
    const rel = await saveDownload(dir, 'demo', fake(`Monthly report ${'a'.repeat(110)}.pdf`, 'long'), log);
    assert.ok(rel);
    const name = path.basename(rel).replace(/^[0-9a-z]+-[0-9a-f]{8}-/, '');
    assert.equal(path.extname(rel), '.pdf');
    assert.equal(name.length, 120);
    assert.equal(readFileSync(path.join(dir, rel), 'utf8'), 'long');
  });
});

test('J: extensionless and very long suffixes stay within the budget; short and unsafe names are kept', async () => {
  await withDir(async (dir) => {
    const strip = (rel?: string) => path.basename(rel ?? '').replace(/^[0-9a-z]+-[0-9a-f]{8}-/, '');
    assert.equal(strip(await saveDownload(dir, 'demo', fake('x'.repeat(200), 'a'), log)).length, 120);
    assert.equal(strip(await saveDownload(dir, 'demo', fake(`a.${'z'.repeat(150)}`, 'a'), log)).length, 120);
    assert.equal(strip(await saveDownload(dir, 'demo', fake('a:b.txt', 'a'), log)), 'a_b.txt');
    assert.equal(strip(await saveDownload(dir, 'demo', fake('', 'a'), log)), 'download');
  });
});
