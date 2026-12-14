import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tempDir } from '../store/helpers.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ingressSnapshot, matchesRunInitiator } from '../../../src/runtime/store/run-initiator.ts';
import { originalsOf, putOriginals, type WireRow } from '../../../src/runtime/devices/sync/ledger-wire.ts';
import { RunRepo } from '../../../src/runtime/store/runs.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';

test('only the original insertion verifies across compaction, reopen and chat recreation', t => {
  const tmp = tempDir();
  const file = join(tmp.dir, 'source.sqlite');
  let db = new Db(file);
  t.after(() => { db.close(); tmp.cleanup(); });
  migrate(db);
  const insert = () => db.exec(`
    INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('chat', 'Test', 'human', 1, 1);
    INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at)
      VALUES ('msg', 'chat', 1, 'per_fixture', 'human', 'Same text', 1);`);
  const snapshot = () => db.tx(() => {
    insert();
    return ingressSnapshot(db, new MessageRepo(db).get('msg')!)!;
  });
  let rolledBack: string | undefined;
  assert.throws(() => db.tx(() => {
    rolledBack = snapshot().contentHash;
    throw new Error('test rollback');
  }), /test rollback/);
  const run = { id: 'run', agentId: 'agent', conversationId: 'chat', trigger: 'message', status: 'running', startedAt: 1 } as const;
  const queue = new WakeQueueImpl({ db, clock: { now: () => 1 } });
  queue.wake({ agentId: run.agentId, conversationId: run.conversationId, reason: 'message' }, snapshot());
  const ids = queue.claim(run.agentId).map(wake => wake.id);
  const source = { ...queue.takeRunInitiator(ids, () => true)!, runId: run.id, agentId: run.agentId, conversationId: run.conversationId };
  assert.notEqual(source.contentHash, rolledBack, 'a rolled-back counter allocation cannot replay its binding');
  const original = db.get('SELECT rowid, * FROM messages');
  const identity = () => db.get<{ insertion_id: number }>('SELECT insertion_id FROM initiator_insertions')?.insertion_id;
  const first = identity()!;
  assert.ok(new RunRepo(db).create(run, source));
  queue.done(ids);
  assert.equal(matchesRunInitiator(db, run.id, source), true);
  const compact = () => {
    db.exec('VACUUM');
    db.close();
    db = new Db(file);
  };
  compact();
  assert.equal(matchesRunInitiator(db, run.id, source), true);
  db.run("DELETE FROM conversations WHERE id = 'chat'");
  assert.equal(identity(), undefined);
  compact();
  const fresh = snapshot();
  assert.deepEqual(db.get('SELECT rowid, * FROM messages'), original, 'even the implicit rowid was recycled');
  assert.ok(identity()! > first);
  assert.notEqual(fresh.contentHash, source.contentHash);
  assert.equal(matchesRunInitiator(db, run.id, source), false);
  assert.equal(matchesRunInitiator(db, run.id, { ...source, ...fresh }), false, 'the old run cannot adopt new evidence');
  assert.ok(new RunRepo(db).create({ ...run, id: 'later' }, { ...source, runId: 'later' }));
  assert.equal(db.get("SELECT initiator_person_id FROM runs WHERE id = 'later'")?.initiator_person_id, null);
});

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
