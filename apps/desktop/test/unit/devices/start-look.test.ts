// 3.1.8: at every start the sync looks for things without a line in the change list. It asked for each one by itself: with 137,403
// synced files that took 10 to 18 s of every start, with the window empty. Check in pages, outside the synchronous part of startup.
// Owns: how often a start asks, and that what has no line still gets one. Never: times.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { FolderStore } from '../../../src/runtime/devices/folders/store.ts';
import { Device } from './folders-rig.ts';
import { Net, settle, type Pc } from './sync-net.ts';

const T = 1_797_900_000_000;
const FILES = 400;
const GARDEN = '00000000000000f1';
const MIRA = '00000000000000a1';

function device(t: TestContext): Pc {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-start-look-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const { pc } = new Device(new Net(), dir, 'pc_a');
  t.after(() => pc.detach());
  return pc;
}

test('a start checks synced files in batches, notes those without a line and leaves the others as they are', async (t) => {
  const pc = device(t);
  const { db } = pc.h;
  const store = new FolderStore(db, () => T);
  store.changed = () => {};
  store.setMember(GARDEN, MIRA, { name: 'Garden', device: 'pc_b', path: 'C:/Garden' }); // another device's copy: only its records are here
  for (let n = 0; n < FILES; n++) store.setRow(GARDEN, MIRA, `plan ${n}.md`, { sha: 'a'.repeat(64), size: 3, at: T, vv: { [MIRA]: 1 } });
  const lines = () => pc.sync.core.feed.of('folder_files');
  assert.equal(lines().length, 0);

  pc.restart();
  assert.equal(lines().length, 0, 'the folder index does not block startup');
  const key = `${GARDEN}/${MIRA}/plan 9.md`;
  store.setRow(GARDEN, MIRA, 'plan 9.md', { sha: 'c'.repeat(64), size: 4, at: T + 1, vv: { [MIRA]: 2 } });
  void pc.sync.core.touch('folder_files', key);
  const edit = pc.sync.core.feed.get('folder_files', key);
  assert.ok(edit && edit.l > 0, 'a write before the scan is noted synchronously');
  await pc.sync.core.ready;
  assert.deepEqual(pc.sync.core.feed.get('folder_files', key), edit, 'the scan keeps that newer edit');
  await settle();
  const first = lines();
  assert.equal(first.length, FILES, 'each has a line now');
  assert.ok(first.every((line) => !line.gone && line.h !== ''));

  store.setRow(GARDEN, MIRA, 'new.md', { sha: 'b'.repeat(64), size: 3, at: T, vv: { [MIRA]: 1 } });
  let asked = 0;
  const { get } = db;
  db.get = ((sql: string, params) => { if (sql.includes('FROM feed') && Array.isArray(params) && params[0] === 'folder_files') asked++; return get.call(db, sql, params); }) as typeof db.get;
  try { pc.restart(); await pc.sync.core.ready; await settle(); } finally { db.get = get; }
  assert.ok(asked < 10, `asked ${asked} times for ${FILES} files`);
  assert.deepEqual(lines().slice(0, FILES), first, 'the lines from before are as they were');
  assert.deepEqual(lines().slice(FILES).map((line) => line.id), [`${GARDEN}/${MIRA}/new.md`]);
});

test('a start looks for stored files without a line only once the app is up, and at the very first start at once', async (t) => {
  const pc = device(t);
  const { db } = pc.h;
  const lines = () => pc.sync.core.feed.of('files');
  const id = (n: number) => n.toString(16).padStart(64, '0');
  for (let n = 0; n < FILES; n++) db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [id(n), 'notes.txt', 'text/plain', 10, T + n]);
  await pc.sync.core.ready;
  db.run("DELETE FROM feed WHERE kind = 'files' AND id IN (?, ?, ?)", [id(3), id(300), id(301)]);
  const kept = lines();

  pc.restart();
  assert.deepEqual(lines(), kept, 'the comparison does not hold up the start');
  db.run('UPDATE files SET name = ? WHERE id = ?', ['plan.txt', id(300)]);
  const edit = pc.sync.core.feed.get('files', id(300));
  assert.ok(edit && edit.by !== '', 'a change before the comparison is noted at once');
  await pc.sync.core.ready;
  assert.deepEqual(pc.sync.core.feed.get('files', id(300)), edit, 'and stays as it is');
  assert.deepEqual([3, 301].map((n) => pc.sync.core.feed.get('files', id(n))).map((line) => line && [line.at, line.l, line.by]), [[T + 3, T + 3, ''], [T + 301, T + 301, '']], 'the others count from when the file was made');
  assert.equal(lines().length, FILES);
  assert.deepEqual(lines().filter((line) => ![3, 300, 301].some((n) => line.id === id(n))), kept, 'the lines from before are as they were');

  db.run("DELETE FROM feed WHERE kind = 'files'");
  pc.restart();
  assert.equal(lines().length, FILES, 'without any line yet they come at once, before the messages that show them');
});

test('which of many things have no line: the change list says it in one go, and one that was removed has its line', (t) => {
  const { feed } = device(t).sync.core;
  feed.put('secrets', 'one', { l: 1, at: T, by: 'pc_a', h: 'x' });
  feed.put('secrets', 'gone', { l: 1, at: T, by: 'pc_a', gone: true });
  feed.put('settings', 'two', { l: 1, at: T, by: 'pc_a', h: 'x' });
  assert.deepEqual(feed.unlisted({ name: 'secrets', keys: () => ['one', 'two', 'gone', 'three'] }), ['two', 'three']);
  assert.deepEqual(feed.unlisted({ name: 'secrets', keys: () => [] }), []);
});
