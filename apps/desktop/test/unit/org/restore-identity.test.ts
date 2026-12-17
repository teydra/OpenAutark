// Restoring an archived agent keeps what identifies it (round 85, G+H): a still-active person as manager stays its manager
// (same rules as an edit), and a numbered name ("Name 2") always passes the name editor's own check (cleanName).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Org } from '../../../src/runtime/org/service.ts';
import { cleanName } from '../../../src/runtime/org/validate.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const PERSON = 'per_abcdefgh';

function restore(archived: Partial<Agent>, others: Array<Partial<Agent>> = [], people: Array<[string, string, string | null]> = [[PERSON, 'active', null]]): Agent {
  const rows = new Map<string, Agent>();
  const put = (row: Partial<Agent>) => rows.set(row.id!, { avatar: { kind: 'initials', value: 'K' }, ...row } as Agent);
  put({ id: 'kim', name: 'Kim', archivedAt: 1, ...archived });
  for (const other of others) put(other);
  const agents = { get: (id: string) => rows.get(id), list: () => [...rows.values()].filter((a) => !a.archivedAt), save: (a: Agent) => rows.set(a.id, a) };
  const d = new DatabaseSync(':memory:');
  d.exec('CREATE TABLE people(id,status,manager_id)');
  for (const [id, status, manager] of people) d.prepare('INSERT INTO people VALUES (?,?,?)').run(id, status, manager);
  const deps = { db: { get: (q: string, p: unknown[]) => d.prepare(q).get(...(p as string[])) }, bus: { emit: () => {} }, clock: { now: () => 2 } };
  try {
    return (Object.assign(Object.create(Org.prototype), { agents, deps }) as Org).restore('kim');
  } finally {
    d.close();
  }
}

test('G: a restored agent stays under its still-active person manager', () => {
  assert.equal(restore({ managerId: PERSON }).managerId, PERSON);
});

test('G: a revoked or missing person manager falls back to the person (no manager set)', () => {
  assert.equal(restore({ managerId: PERSON }, [], [[PERSON, 'revoked', null]]).managerId, undefined);
  assert.equal(restore({ managerId: PERSON }, [], []).managerId, undefined);
});

test('G: a person manager who reports up to the agent is no cycle-free manager – fallback', () => {
  // the person reports to agent "kim" itself (stored chain), so kim under that person would loop
  assert.equal(restore({ managerId: PERSON }, [], [[PERSON, 'active', 'kim']]).managerId, undefined);
});

test('G: an active agent manager is still kept', () => {
  assert.equal(restore({ managerId: 'lead' }, [{ id: 'lead', name: 'Lead' }]).managerId, 'lead');
});

test('H: a taken 80-character name gets a suffix that still passes cleanName', () => {
  const name = 'K'.repeat(80);
  const saved = restore({ name }, [{ id: 'lead', name }]);
  assert.equal(saved.name, `${'K'.repeat(78)} 2`);
  assert.doesNotThrow(() => cleanName(saved.name));
});

test('H: shortening never splits a surrogate pair, and uniqueness is checked on the real candidate', () => {
  const name = `a${'😀'.repeat(39)}`; // 79 UTF-16 units: room for 78 would cut the last pair in half
  const base = `a${'😀'.repeat(38)}`;
  const saved = restore({ name }, [{ id: 'lead', name }, { id: 'two', name: `${base} 2` }]);
  assert.doesNotThrow(() => cleanName(saved.name));
  assert.equal(saved.name, `${base} 3`, 'the shortened candidate " 2" was taken, so " 3"; no lone surrogate');
});
