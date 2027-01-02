// Migrations above the baseline run in ascending order, and the recorded version never goes back (db/migrate.ts).
// Owns: these checks only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { BASELINE, migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { memoryDb } from './helpers.ts';

const FILE = 'f'.repeat(64);

test('migrations apply in ascending list order from the baseline on; the recorded version never goes back', () => {
  const db = new Db(':memory:');
  const recorded = () => Number(db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema'`)?.value ?? 0);
  const steps: number[] = [];
  for (let until = BASELINE; until <= SCHEMA_VERSION; until++) { migrate(db, { until }); steps.push(recorded()); }
  steps.forEach((value, index) => {
    assert.ok(value <= BASELINE + index, `nothing above ${BASELINE + index} applied yet`);
    if (index) assert.ok(value >= steps[index - 1], `the recorded version never goes back (step ${BASELINE + index})`);
  });
  assert.equal(steps[0], BASELINE);
  assert.equal(steps.at(-1), SCHEMA_VERSION);
});

test('media rows reference stored files and are searchable through media_fts', () => {
  const db = memoryDb();
  const insertMedia = () => db.run(
    `INSERT INTO media (file_id, kind, mime, name, tags, created_at, updated_at) VALUES (?, 'image', 'image/png', 'logo.png', '["brand"]', 1, 1)`, [FILE],
  );
  assert.throws(insertMedia, /FOREIGN KEY/); // no file row yet
  db.run(`INSERT INTO files (id, name, mime, size, created_at) VALUES (?, 'logo.png', 'image/png', 3, 1)`, [FILE]);
  insertMedia();
  db.run('INSERT INTO media_fts (file_id, name, description, tags) VALUES (?, ?, ?, ?)', [FILE, 'logo.png', 'Blue company logo', 'brand']);
  const hits = db.all<{ file_id: string }>(`SELECT file_id FROM media_fts WHERE media_fts MATCH 'logo'`);
  assert.deepEqual(hits.map((hit) => hit.file_id), [FILE]);
});
