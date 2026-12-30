// Every start compares the shared tables with the change list (devices/sync/feed.ts, watch). 28.12.2026: with 226,000 files
// this read each file's whole row, its text preview included, and kept a start waiting 5 s although nothing was missing.
// Owns: the assertions of that comparison: what it adds, and that it reads whole rows only where a line is missing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { TABLES } from '../../../src/runtime/devices/sync/tables.ts';
import { memoryDb } from '../store/helpers.ts';

const file = (db: ReturnType<typeof memoryDb>, id: string, at: number) =>
  db.run("INSERT INTO files (id, name, mime, size, created_at, text_preview) VALUES (?, ?, 'text/plain', 1, ?, 'a long text')", [id, `${id}.txt`, at]);

test('rows without a line get one with their own time, oldest first; a line that stands stays as it is', () => {
  const db = memoryDb();
  const feed = new Feed(db, () => 1000);
  feed.put('files', 'known', { l: 7, at: 7, by: 'pc' });
  file(db, 'known', 5);
  file(db, 'a-late', 30);
  file(db, 'b-early', 20);
  feed.watch()();
  assert.deepEqual(feed.of('files').map(({ id }) => id), ['known'], 'the large table waits until the app is up');
  assert.equal([...feed.missingRows()].reduce((sum, added) => sum + added, 0), 2);
  assert.deepEqual([...feed.missingRows()], [0], 'a second look finds nothing left');
  const lines = feed.of('files').map(({ id, l, at, by, gone }) => ({ id, l, at, by, gone }));
  assert.deepEqual(lines, [
    { id: 'known', l: 7, at: 7, by: 'pc', gone: false },
    { id: 'b-early', l: 20, at: 20, by: '', gone: false },
    { id: 'a-late', l: 30, at: 30, by: '', gone: false },
  ]);
  db.close();
});

test('a start walks the ids in the index and never through the whole rows of the big tables', () => {
  const db = memoryDb();
  const asked = new Map<string, string>();
  const run = db.run.bind(db);
  db.run = (sql, params) => {
    if (sql.trimStart().startsWith('INSERT INTO feed') && Array.isArray(params) && params.length === 2) asked.set(String(params[0]), sql);
    return run(sql, params);
  };
  new Feed(db, () => 1000).watch()();
  assert.deepEqual([...asked.keys()].sort(), TABLES.map((table) => table.name).sort());
  for (const name of ['files', 'messages']) {
    const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${asked.get(name)!}`, [name, name]).map((step) => step.detail);
    assert.ok(plan.some((step) => step.startsWith('SCAN k USING COVERING INDEX')), plan.join('\n'));
    assert.deepEqual(plan.filter((step) => /^SCAN t\b/.test(step)), [], plan.join('\n'));
  }
  db.close();
});