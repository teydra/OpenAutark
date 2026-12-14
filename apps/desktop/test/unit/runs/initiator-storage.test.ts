import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { originalsOf, putOriginals, type WireRow } from '../../../src/runtime/devices/sync/ledger-wire.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';

test('reserved initiator is null for old and ordinary runs and not exposed or overwritten by saves', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 138 });
  db.run("INSERT INTO runs (id, agent_id, trigger, status) VALUES ('old', 'a', 'message', 'running')");
  migrate(db, { until: 139 });
  db.run("INSERT INTO runs (id, agent_id, trigger, status, initiator_person_id) VALUES ('legacy', 'a', 'message', 'done', 'per_existing')");
  migrate(db);
  const legacy = db.get("SELECT * FROM runs WHERE id = 'legacy'")!;
  assert.equal(legacy.initiator_person_id, 'per_existing');
  assert.equal(legacy.initiator_message_id, null);
  assert.equal(legacy.initiator_message_seq, null);
  assert.equal(legacy.initiator_content_hash, null);
  const repo = new RunRepo(db);
  const run = { id: 'new', agentId: 'a', trigger: 'message' as const, status: 'running' as const };
  repo.save(run);
  const value = (id: string) => db.get<{ initiator_person_id: string | null }>('SELECT initiator_person_id FROM runs WHERE id = ?', [id])?.initiator_person_id;
  assert.equal(value('old'), null);
  assert.equal(value('new'), null);
  // Synthetic only: ordinary save and retry paths cannot set or overwrite this reserved value.
  db.run("UPDATE runs SET initiator_person_id = 'person-stable' WHERE id = 'new'");
  repo.save({ ...run, status: 'done' });
  assert.equal(value('new'), 'person-stable');
  assert.equal('initiatorPersonId' in repo.get('new')!, false);
  db.raw.close();
});

test('sync ignores an untrusted attribution and leaves a new copy null', () => {
  const db = new Db(':memory:');
  migrate(db);
  const local = { initiator_person_id: 'per_fixture', initiator_message_id: 'msg_fixture', initiator_message_seq: 3, initiator_content_hash: 'digest' };
  const wire = { id: 'remote', agent_id: 'a', conversation_id: null, trigger: 'message', status: 'done', started_at: 1, ended_at: 2, ...local };
  putOriginals(db, { runs: [wire], items: [] }, 'remote-device');
  const copy = db.get("SELECT * FROM runs WHERE id = 'remote'")!;
  for (const key of Object.keys(local)) assert.equal(copy[key], null);

  db.run('UPDATE runs SET initiator_person_id = ?, initiator_message_id = ?, initiator_message_seq = ?, initiator_content_hash = ?', Object.values(local));
  db.run("INSERT INTO run_items(id, run_id, seq, kind, data, created_at) VALUES ('item1', 'remote', 1, 'note', '{}', 1)");
  const [out] = originalsOf(db, [{ state: 'keep', ref: 'item:item1' } as WireRow]).runs;
  for (const key of Object.keys(local)) assert.equal(Object.hasOwn(out, key), false);
  db.raw.close();
});
