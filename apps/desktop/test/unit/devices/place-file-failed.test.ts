// A transfer that cannot be put in place leaves no empty file under the final name, and never removes anyone's bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { placeFile } from '../../../src/runtime/devices/files/index.ts';

async function refused(rename: (from: string, to: string) => void, run: () => Promise<unknown>): Promise<void> {
  const real = fs.rename;
  fs.rename = async (from, to) => { rename(String(from), String(to)); throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  syncBuiltinESMExports();
  try { await assert.rejects(run(), { code: 'EBUSY' }); } finally { fs.rename = real; syncBuiltinESMExports(); }
}

test('a refused rename takes its empty reservation back, so the retry gets the same name', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'place-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const part = path.join(dir, '.t.part');
  writeFileSync(path.join(dir, 'invoice.txt'), 'old');
  writeFileSync(part, 'paid');
  await refused(() => undefined, () => placeFile(part, dir, 'invoice.txt'));
  assert.deepEqual(readdirSync(dir).sort(), ['.t.part', 'invoice.txt']);
  assert.equal(readFileSync(path.join(dir, 'invoice.txt'), 'utf8'), 'old');
  assert.equal(path.basename(await placeFile(part, dir, 'invoice.txt')), 'invoice (2).txt');
});

test('a reservation someone filled meanwhile stays', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'place-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const part = path.join(dir, '.t.part');
  writeFileSync(part, 'paid');
  await refused((_from, to) => writeFileSync(to, 'theirs'), () => placeFile(part, dir, 'invoice.txt'));
  assert.equal(readFileSync(path.join(dir, 'invoice.txt'), 'utf8'), 'theirs');
});
