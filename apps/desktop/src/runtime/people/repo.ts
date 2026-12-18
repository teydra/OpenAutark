// People repository (F-52, migration 41): rows of `people` and `people_audit` ↔ model, plus the
// small reads the org service uses to accept a person as an agent's manager (activePerson,
// personManagerId for the one cycle walk across people and agents, people/manager.ts).
// The owner's row ('human') holds title, avatar, manager and scopes; its name is the profile name
// (the service fills it in). F13: a person's role is stored in the scopes column as `role: 'ceo'` (no column of its
// own; a change of it travels on a line of its own, devices/sync/kinds/assigned.ts); the owner's row is always 'ceo'.
// Owns: SQL for these two tables. Never: tokens (people/tokens.ts), events or policy.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Person, PersonAudit } from '../../shared/model/people.ts';
import { json, toJson, type Db } from '../db/database.ts';
import { cleanScopes, toPerson } from '../../shared/model/from-row.ts';

type Row = Record<string, unknown>;

/** Stored scopes as a complete set, and a row as its Person – the one reading every device uses (shared/model/from-row.ts). */
export { cleanScopes, toPerson };

/** True when `id` is a person who has not been revoked (an agent's or person's manager may be one). */
export function activePerson(db: Db, id: string): boolean {
  try {
    return Boolean(db.get(`SELECT 1 FROM people WHERE id = ? AND status <> 'revoked'`, [id]));
  } catch {
    return false; // a database without the table (it never had people)
  }
}

/** The manager of a person (or of the owner) as stored; undefined at the top or without the table. */
export function personManagerId(db: Db, id: string): string | undefined {
  try {
    const row = db.get<{ manager_id: string | null }>('SELECT manager_id FROM people WHERE id = ?', [id]);
    return row?.manager_id ? String(row.manager_id) : undefined;
  } catch {
    return undefined;
  }
}

export class PeopleRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  get(id: string): Person | undefined {
    const row = this.db.get<Row>('SELECT * FROM people WHERE id = ?', [id]);
    return row ? toPerson(row) : undefined;
  }

  /** The owner first, then by name. */
  list(): Person[] {
    return this.db.all<Row>(`SELECT * FROM people ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, name COLLATE NOCASE, created_at`, [HUMAN_ID]).map(toPerson);
  }

  save(person: Person): void {
    this.db.run(
      `INSERT INTO people (id, name, title, avatar, manager_id, scopes, status, created_at, updated_at, joined_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, title = excluded.title, avatar = excluded.avatar, manager_id = excluded.manager_id,
         scopes = excluded.scopes, status = excluded.status, updated_at = excluded.updated_at, joined_at = excluded.joined_at, revoked_at = excluded.revoked_at`,
      [person.id, person.name, person.title, toJson(person.avatar), person.managerId ?? null,
        toJson(person.role === 'ceo' && person.id !== HUMAN_ID ? { ...person.scopes, role: 'ceo' } : person.scopes), person.status,
        person.createdAt, person.updatedAt, person.joinedAt ?? null, person.revokedAt ?? null],
    );
  }

  /** F14: a removed person's row and audit lines go. */
  remove(id: string): void {
    this.db.tx(() => {
      this.db.run('DELETE FROM people_audit WHERE person_id = ?', [id]);
      this.db.run('DELETE FROM people WHERE id = ?', [id]);
    });
  }

  /** People (and the owner) who report to `managerId`. */
  reports(managerId: string): Person[] {
    return this.db.all<Row>('SELECT * FROM people WHERE manager_id = ? ORDER BY name COLLATE NOCASE', [managerId]).map(toPerson);
  }

  audit(personId: string, at: number, actor: string, action: PersonAudit['action'], details: Record<string, unknown> = {}): void {
    this.db.run('INSERT INTO people_audit (person_id, at, actor, action, details) VALUES (?, ?, ?, ?, ?)', [personId, at, actor, action, toJson(details)]);
  }

  auditOf(personId: string, limit = 100): PersonAudit[] {
    return this.db.all<Row>('SELECT * FROM people_audit WHERE person_id = ? ORDER BY at DESC, id DESC LIMIT ?', [personId, Math.min(Math.max(limit, 1), 500)]).map(toAudit);
  }

  /** Every line with one of these actions, over all people, the newest first. */
  auditWith(actions: ReadonlyArray<PersonAudit['action']>): Array<PersonAudit & { personId: string }> {
    return this.db.all<Row>(`SELECT * FROM people_audit WHERE action IN (${actions.map(() => '?').join(', ')}) ORDER BY at DESC, id DESC`, [...actions])
      .map((row) => ({ ...toAudit(row), personId: String(row.person_id) }));
  }
}

const toAudit = (row: Row): PersonAudit => ({
  at: Number(row.at), actor: String(row.actor), action: String(row.action) as PersonAudit['action'], details: json<Record<string, unknown>>(row.details, {}),
});
