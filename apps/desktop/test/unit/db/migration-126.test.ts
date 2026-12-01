import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';

test('126 keeps the rows and indexes the device-sync cursor and settlement queries', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 114 });
  db.run("INSERT INTO kv (ns, key, value, updated_at) VALUES ('sync', 'a', 'v', 10)");
  migrate(db);
  assert.ok(SCHEMA_VERSION >= 126);
  assert.deepEqual(migrate(db), { from: SCHEMA_VERSION, to: SCHEMA_VERSION });
  assert.equal(db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'sync' AND key = 'a'")?.value, 'v');
  const plan = (sql: string, args: (string | number)[]) => db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, args).map((row) => row.detail).join(' ');
  assert.match(plan('SELECT MAX(changed) FROM context_items WHERE agent_id = ?', ['a']), /context_items_agent_changed/);
  assert.match(plan('SELECT agent_id FROM context_items INDEXED BY context_items_local_changed WHERE changed > ? AND pc IS NULL', [0]), /context_items_local_changed/);
  assert.match(plan('SELECT key, value, updated_at FROM kv WHERE ns = ? AND updated_at > ? ORDER BY updated_at, key', ['sync', 0]), /kv_ns_updated_key/);
  assert.match(plan('SELECT MAX(ended_at) FROM runs WHERE agent_id = ?', ['a']), /runs_agent_ended/);
});
