// A restored database gets a new sync list id (machine-bound.ts newSyncFeed): the backup's `seq` restarts lower, so a
// device that read further must not keep asking "after N" on the same id – it would miss the lines written since.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { newSyncFeed } from '../../../src/runtime/portability/machine-bound.ts';

test('a restore drops the sync list id and nothing else', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE kv (ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT, updated_at INTEGER, PRIMARY KEY (ns, key))');
    const add = db.prepare('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, 1)');
    add.run('sync.feed', 'epoch', '"backup-epoch"');
    add.run('sync.pos', 'dev_phone', '{"epoch":"x","after":800}');
    add.run('device', 'identity', '{}');
    newSyncFeed(db);
    const left = db.prepare('SELECT ns, key FROM kv ORDER BY ns, key').all().map((row) => `${row.ns}/${row.key}`);
    assert.deepEqual(left, ['device/identity', 'sync.pos/dev_phone'], 'only the list id goes; feed.ts epoch() makes a new one at the next start');
  } finally { db.close(); }
});
