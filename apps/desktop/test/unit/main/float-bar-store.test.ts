// The bubble's place once per PC (src/main/float-bar-store.ts, task_zbnv2b3h, Konrad 29.11.2026): the first valid old
// file of a company is moved to the shared file the moment the holder loads it – so the next company to take the bubble
// finds the same place, not its own old one –, a valid shared file is never overwritten by an old one, and writes are
// whole files. Real files in a temp folder; nothing touches a company's data.
// Owns: these assertions only. Never: opens a bubble or reads a company's data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FLOAT_PLACE_FILE, floatPlaceStore } from '../../../src/main/float-bar-store.ts';

const temp: string[] = [];
process.on('exit', () => { for (const dir of temp) rmSync(dir, { recursive: true, force: true }); });
function folders() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'autark-place-test-'));
  temp.push(root);
  const shared = path.join(root, 'Autark Companies', FLOAT_PLACE_FILE);
  const first = path.join(root, 'Autark', FLOAT_PLACE_FILE);
  const second = path.join(root, 'Autark Companies', 'company-2', FLOAT_PLACE_FILE);
  mkdirSync(path.dirname(first), { recursive: true });
  mkdirSync(path.dirname(second), { recursive: true });
  return { root, shared, first, second };
}
const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as unknown;

test('the first valid old place is written to the shared file at once, so a hand-over does not jump', () => {
  const { shared, first, second } = folders();
  writeFileSync(first, JSON.stringify({ x: 100, y: 200, look: 'tab' }));
  writeFileSync(second, JSON.stringify({ x: 900, y: 40, look: 'dot' }));
  assert.equal(existsSync(shared), false);
  const holder = floatPlaceStore({ shared, own: first });
  assert.deepEqual(holder.load(), { x: 100, y: 200, look: 'tab' });
  assert.deepEqual(readJson(shared), { x: 100, y: 200, look: 'tab' }, 'migrated on load, before the person moves anything');
  // the other company takes the bubble next: same place, its own older file is not used
  assert.deepEqual(floatPlaceStore({ shared, own: second }).load(), { x: 100, y: 200, look: 'tab' });
  assert.deepEqual(readJson(shared), { x: 100, y: 200, look: 'tab' });
});

test('a valid shared place is never replaced by an old one; saves go to the shared file only', () => {
  const { shared, first, second } = folders();
  writeFileSync(shared, JSON.stringify({ x: 5, y: 6, look: 'dot', hidden: true }));
  writeFileSync(second, JSON.stringify({ x: 900, y: 40, look: 'tab' }));
  const store = floatPlaceStore({ shared, own: second });
  assert.deepEqual(store.load(), { x: 5, y: 6, look: 'dot', hidden: true });
  assert.deepEqual(readJson(shared), { x: 5, y: 6, look: 'dot', hidden: true });
  store.save({ x: 7, y: 8, look: 'tab' });
  assert.deepEqual(readJson(shared), { x: 7, y: 8, look: 'tab' });
  assert.deepEqual(readJson(second), { x: 900, y: 40, look: 'tab' }, 'the company\'s old file stays as it was');
  assert.equal(existsSync(first), false);
  assert.deepEqual(readdirSync(path.dirname(shared)).filter((name) => name.endsWith('.tmp')), [], 'no temp file left behind');
});

test('an invalid shared file or an invalid old one is no place; the next valid one counts', () => {
  const { shared, first, second } = folders();
  assert.equal(floatPlaceStore({ shared, own: first }).load(), null, 'nothing anywhere: the bubble starts at its default');
  assert.equal(existsSync(shared), false, 'nothing to migrate');
  writeFileSync(shared, '{"x":1'); // half a file
  writeFileSync(first, JSON.stringify({ x: 'a', y: 2 }));
  writeFileSync(second, JSON.stringify({ x: 11, y: 22, look: 'weird', hidden: 'yes', extra: 1 }));
  assert.equal(floatPlaceStore({ shared, own: first }).load(), null, 'invalid old file: no place, and the broken shared one is left alone');
  assert.deepEqual(floatPlaceStore({ shared, own: second }).load(), { x: 11, y: 22, look: 'dot' }, 'cleaned to what the bubble knows');
  assert.deepEqual(readJson(shared), { x: 11, y: 22, look: 'dot' }, 'the broken shared file is replaced whole');
  for (const bad of ['null', '[]', '"x"', '{"x":null,"y":1}', '{"x":1e999,"y":1}']) {
    writeFileSync(shared, bad);
    assert.equal(floatPlaceStore({ shared, own: shared }).load(), null, bad);
  }
});

test('where shared and own are the same file (no companies folder), nothing is migrated or copied', () => {
  const { first } = folders();
  const store = floatPlaceStore({ shared: first, own: first });
  assert.equal(store.load(), null);
  store.save({ x: 1, y: 2, look: 'dot' });
  assert.deepEqual(store.load(), { x: 1, y: 2, look: 'dot' });
});

test('an I/O error is not absence: neither load nor save replaces unreadable data', () => {
  const { shared, first, second } = folders();
  mkdirSync(shared); // reading a directory is an I/O error
  writeFileSync(first, JSON.stringify({ x: 3, y: 4, look: 'dot' }));
  const withLegacy = floatPlaceStore({ shared, own: first });
  const next = { x: 1, y: 1, look: 'dot' } as const;
  assert.throws(() => withLegacy.load(), { code: 'EISDIR' });
  assert.throws(() => withLegacy.save(next), { code: 'EISDIR' });
  rmSync(shared, { recursive: true });
  mkdirSync(second);
  const unreadableLegacy = floatPlaceStore({ shared, own: second });
  assert.throws(() => unreadableLegacy.load(), { code: 'EISDIR' });
  assert.throws(() => unreadableLegacy.save(next), { code: 'EISDIR' });
  assert.equal(existsSync(shared), false);
});
