import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { putOriginals } from '../../../src/runtime/devices/sync/ledger-wire.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';

test('reserved initiator is null for old and ordinary runs and not exposed or overwritten by saves', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 138 });
  db.run("INSERT INTO runs (id, agent_id, trigger, status) VALUES ('old', 'a', 'message', 'running')");
  migrate(db);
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
  const wire = { id: 'remote', agent_id: 'a', conversation_id: null, trigger: 'message', status: 'done', started_at: 1, ended_at: 2, initiator_person_id: 'forged' };
  putOriginals(db, { runs: [wire], items: [] }, 'remote-device');
  assert.equal(db.get<{ initiator_person_id: string | null }>("SELECT initiator_person_id FROM runs WHERE id = 'remote'")?.initiator_person_id, null);
  db.raw.close();
});
