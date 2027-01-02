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
