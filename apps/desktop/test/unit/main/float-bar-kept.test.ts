// 18.12.2026: the bubble's place and whether it is hidden belong to the person, as the bubble does (src/main/float-bar-kept.ts):
// one file beside the companies' folders, so a removed or restored company changes nothing; the place from before, in the
// first company's folder, is taken over once and left there.
// Owns: these assertions only, in a fresh temp folder. Never: the person's own place file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bubblePlaceFile, keptPlace } from '../../../src/main/float-bar-kept.ts';
import { bubbleLockAddress } from '../../../src/main/bubble-owner.ts';

function folders(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-place-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = path.join(dir, 'Autark');
  mkdirSync(first);
  return { file: bubblePlaceFile(dir, 'Autark', true), old: path.join(first, 'float-bar.json'), dir };
}

test('the place lives beside the companies\' folders, in the folder of the macOS lock; a development run has its own', () => {
  const data = path.join('x', 'data');
  const file = bubblePlaceFile(data, 'Autark', true);
  assert.equal(path.dirname(file), path.join(data, 'Autark Bubble'));
  assert.notEqual(bubblePlaceFile(data, 'Autark', false), file);
  const lock = bubbleLockAddress({ platform: 'darwin', home: '/Users/a', product: 'Autark', packaged: true })!;
  assert.equal(path.posix.basename(path.posix.dirname(lock)), path.basename(path.dirname(file)));
});

test('the place from before is taken over once; from then on only the new file counts', (t) => {
  const { file, old } = folders(t);
  writeFileSync(old, JSON.stringify({ x: 5, y: 6, look: 'tab', hidden: true }));
  const kept = keptPlace(file, old);
  assert.deepEqual(kept.load(), { x: 5, y: 6, look: 'tab', hidden: true });
  kept.save({ x: 7, y: 8, look: 'dot' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { x: 7, y: 8, look: 'dot' });
  assert.deepEqual(JSON.parse(readFileSync(old, 'utf8')), { x: 5, y: 6, look: 'tab', hidden: true }, 'the old file is left alone');
  assert.deepEqual(keptPlace(file, old).load(), { x: 7, y: 8, look: 'dot' });
});

test('no place yet, or one nobody can read: the bubble starts at its first place, never at the old one again', (t) => {
  const { file, old } = folders(t);
  assert.equal(keptPlace(file, old).load(), null);
  assert.equal(existsSync(file), false, 'reading makes nothing');
  writeFileSync(old, JSON.stringify({ x: 5, y: 6, look: 'dot' }));
  mkdirSync(path.dirname(file));
  writeFileSync(file, '{"x":');
  assert.equal(keptPlace(file, old).load(), null);
});
