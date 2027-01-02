// Einfach-Runde 2 point 1 (30.11.2026): one split between a person and an agent (isHumanActor), and an edit that writes the
// row before SYSTEM.md. On an employee's PC the company's CEO is 'owner' (rows arrive in the person's terms,
// devices/sync/employee.ts); an agent managed by them ('Lena' in company-4) failed every save with FOREIGN KEY constraint
// failed – after SYSTEM.md was already written, so the changed file travelled to the other PC and back (1,158 warnings).
// Owns: these assertions only. Never: a real company database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isHumanActor, OWNER_ALIAS } from '../../../src/shared/model/people.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { agent } from '../chat/harness.ts';
import { coreFixture } from '../agent-core/fixture.ts';
import { memoryDb } from '../store/helpers.ts';

test("an employee's PC: an agent whose manager is 'owner' saves with foreign keys on, into person_manager_id", () => {
  const db = memoryDb();
  const repo = new AgentRepo(db);
  const lena = agent('ag_lena0001', 'Lena', { managerId: OWNER_ALIAS, createdAt: 1, updatedAt: 1 });
  assert.doesNotThrow(() => repo.save(lena));
  const row = db.get<{ manager_id: string | null; person_manager_id: string | null }>('SELECT manager_id, person_manager_id FROM agents WHERE id = ?', [lena.id]);
  assert.deepEqual({ ...row }, { manager_id: null, person_manager_id: OWNER_ALIAS });
  assert.doesNotThrow(() => repo.save({ ...repo.get(lena.id)!, role: 'Bookkeeper', updatedAt: 2 }), 'a later save too');
  assert.equal(repo.get(lena.id)?.managerId, OWNER_ALIAS);
});

test('a refused save leaves SYSTEM.md untouched – nothing for the file sync to carry', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Keep me.', createdBy: 'human' });
    f.core.start();
    // A manager this PC has no row for (a linked PC's row): the next save fails the foreign key.
    f.db.run('PRAGMA foreign_keys = OFF');
    f.db.run("UPDATE agents SET manager_id = 'ag_gone0001' WHERE id = ?", [writer.id]);
    f.db.run('PRAGMA foreign_keys = ON');
    const before = readFileSync(f.file(writer.id), 'utf8');
    assert.throws(() => f.org.update(writer.id, { instructions: 'Lost?', role: 'Editor' }), /FOREIGN KEY/);
    assert.equal(readFileSync(f.file(writer.id), 'utf8'), before, 'the file is as it was');
    assert.equal(f.org.instructions(writer.id), 'Keep me.');
    assert.notEqual(f.org.get(writer.id)?.role, 'Editor', 'and so is the row');
  } finally { f.cleanup(); }
});

test('a refused write takes the row back', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Keep me.', createdBy: 'human' });
    const failing = { resolveHome: (value: string) => f.core.resolveHome(value), read: (id: string) => f.core.read(id), created: () => {}, write: () => { throw new Error('SYSTEM.md cannot be written'); } };
    f.org.setCoreFiles(failing);
    assert.throws(() => f.org.update(writer.id, { instructions: 'New.', role: 'Editor' }), /cannot be written/);
    assert.notEqual(f.org.get(writer.id)?.role, 'Editor');
  } finally { f.cleanup(); }
});
