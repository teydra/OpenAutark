import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { DB_FILE } from '../../../src/runtime/portability/backup.ts';
import { exportCompany } from '../../../src/runtime/portability/company.ts';
import { scrubInitiators } from '../../../src/runtime/portability/run-initiator.ts';
import { portabilityFixture } from './fixture.ts';

test('portable backups and company exports keep history and clear attribution only on the copy', async t => {
  const f = portabilityFixture({ fileDb: true });
  t.after(() => f.cleanup());
  f.db.exec(`
    INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('chat', 'Test', 'human', 1, 1);
    INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, created_at)
      VALUES ('msg_fixture', 'chat', 3, 'per_fixture', 'human', 1);
    INSERT INTO initiator_insertions (message_id) VALUES ('msg_fixture');`);
  f.db.run(`INSERT INTO runs (id, agent_id, trigger, status, initiator_person_id, initiator_message_id, initiator_message_seq, initiator_content_hash)
    VALUES ('synthetic-run', ?, 'message', 'done', 'per_fixture', 'msg_fixture', 3, 'hash')`, [f.manager.id]);
  const backup = await f.portability.backup();
  const services = { ...f.s, secrets: { ...f.s.secrets, groups: () => [] } };
  const exported = await exportCompany(services, dir => f.portability.backup(dir), f.root, 'Synthetic company');
  const sql = "SELECT status, initiator_person_id, initiator_message_id, initiator_message_seq, initiator_content_hash FROM runs WHERE id = 'synthetic-run'";
  for (const folder of [backup.path, exported.path]) {
    using copy = new DatabaseSync(path.join(folder, DB_FILE), { readOnly: true });
    assert.equal(copy.prepare('SELECT 1 FROM initiator_insertions').get(), undefined);
    assert.ok(copy.prepare("SELECT 1 FROM messages WHERE id = 'msg_fixture'").get());
    assert.deepEqual({ ...copy.prepare(sql).get() }, {
      status: 'done', initiator_person_id: null, initiator_message_id: null, initiator_message_seq: null, initiator_content_hash: null,
    });
  }
  assert.ok(f.db.get('SELECT 1 FROM initiator_insertions'));
  assert.deepEqual({ ...f.db.get<Record<string, unknown>>(sql) }, {
    status: 'done', initiator_person_id: 'per_fixture', initiator_message_id: 'msg_fixture', initiator_message_seq: 3, initiator_content_hash: 'hash',
  });
});

test('a backup cannot be published if clearing attribution fails', async t => {
  const f = portabilityFixture({ fileDb: true });
  t.after(() => f.cleanup());
  f.db.run(`INSERT INTO runs (id, agent_id, trigger, status, initiator_person_id)
    VALUES ('synthetic-run', ?, 'message', 'done', 'per_fixture')`, [f.manager.id]);
  f.db.exec('CREATE TRIGGER keep BEFORE UPDATE OF initiator_person_id ON runs BEGIN SELECT RAISE(IGNORE); END');
  const folder = path.join(f.root, 'export');
  await assert.rejects(f.portability.backup(folder), { code: 'bad_request', message: 'Backup run attribution could not be cleared.' });
  assert.equal(existsSync(folder), false);
  assert.equal(f.db.get("SELECT initiator_person_id FROM runs WHERE id = 'synthetic-run'")?.initiator_person_id, 'per_fixture');
});
