// Migration 128 (round 04.12.2026, DESIGN-2 §3/§4): the check-in's wakes under its earlier source go – every other wake, the
// check-in under its own source included, stays – and the library's voter id goes while the rest of kv stays.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

const T = Date.UTC(2026, 11, 4, 9);

test('migration 128: the earlier check-in rows and the library voter id go, nothing else', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 127 });
  const wake = (id: string, source: string | null) =>
    db.run('INSERT INTO wakes (id, agent_id, reason, due_at, created_at, source) VALUES (?, ?, ?, ?, ?, ?)', [id, 'ag_tom', 'schedule', T, T, source]);
  wake('wk_old', 'not-done'); // the source before this round
  wake('wk_now', 'check-in');
  wake('wk_mail', 'app:mail');
  wake('wk_chat', null);
  const kv = (ns: string, key: string) => db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', [ns, key, '"x"', T]);
  kv('library', 'voter');
  kv('library', 'catalog');
  kv('idle', 'ag_tom');

  migrate(db);
  assert.deepEqual(db.all<{ id: string }>('SELECT id FROM wakes ORDER BY id').map((row) => row.id), ['wk_chat', 'wk_mail', 'wk_now']);
  assert.deepEqual(db.all<{ ns: string; key: string }>('SELECT ns, key FROM kv ORDER BY ns, key').map((row) => `${row.ns}/${row.key}`), ['idle/ag_tom', 'library/catalog']);
});
