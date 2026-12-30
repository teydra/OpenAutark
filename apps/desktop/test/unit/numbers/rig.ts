// A company database as 0.3.23 left it (schema 116) – the owner, two colleagues, three agents, PCs whose ids carry their
// first start, phones – migrated to now (120 adds the number lists, 121 numbers what is there). For the numbers tests.
// Owns: that rig. Never: assertions.

import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { newId } from '../../../src/shared/ids.ts';

export const T = Date.UTC(2026, 10, 1);
export const clock = { now: () => T + 1_000_000 };
/** A PC's id carries the time of its first start (shared/ids.ts newId('dev', time)). */
export const pcId = (at: number) => newId('dev', at);

export interface Seed {
  self: string;
  /** false: nobody but the owner was ever a user here. */
  people?: boolean;
  pcs: Array<{ id: string; name: string; personId?: string; revoked?: number; employer?: boolean }>;
  phones: Array<{ id: string; name: string; pairedAt: number; revoked?: number; personId?: string }>;
}

export function company(seed: Seed): Db {
  const db = new Db(':memory:');
  migrate(db, { until: 116 });
  db.run(`INSERT INTO people (id, name, title, status, created_at, updated_at) VALUES ('human', '', 'CEO', 'active', ?, ?)`, [T, T]);
  if (seed.people !== false) db.run(`INSERT INTO people (id, name, title, status, created_at, updated_at, manager_id) VALUES ('per_anna0001', 'Anna', 'Sales', 'active', ?, ?, 'human')`, [T + 30, T + 30]);
  if (seed.people !== false) db.run(`INSERT INTO people (id, name, title, status, created_at, updated_at) VALUES ('per_gone0001', 'Gone', '', 'revoked', ?, ?)`, [T + 40, T + 40]);
  const agent = (id: string, name: string, at: number, manager: string | null, archived: number | null = null) =>
    db.run(`INSERT INTO agents (id, name, role, avatar, manager_id, created_by, created_at, updated_at, archived_at) VALUES (?, ?, 'Role', '{}', ?, 'human', ?, ?, ?)`, [id, name, manager, at, at, archived]);
  agent('ag_manager1', 'Manager', T + 10, null);
  agent('ag_ida00001', 'Ida', T + 20, 'ag_manager1');
  agent('ag_old00001', 'Old', T + 25, null, T + 50);
  const device = (id: string, name: string, kind: string, self: boolean, pairedAt: number | null, revoked?: number, personId?: string, employer?: boolean) =>
    db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, paired_at, revoked_at, allow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, name, kind, kind === 'pc' ? 'home' : 'client', `fp_${id}`, `key_${id}`, self ? 1 : 0, pairedAt, revoked ?? null, JSON.stringify({ ...(personId ? { personId } : {}), ...(employer ? { joinedAs: 'employee' } : {}) })]);
  for (const pc of seed.pcs) device(pc.id, pc.name, 'pc', pc.id === seed.self, pc.id === seed.self ? null : T + 500, pc.revoked, pc.personId, pc.employer);
  for (const phone of seed.phones) device(phone.id, phone.name, 'phone', false, phone.pairedAt, phone.revoked, phone.personId);
  migrate(db);
  return db;
}

export const first = pcId(T - 5_000_000); // the company's first PC
export const second = pcId(T - 1_000_000);
const employee = pcId(T - 3_000_000);
export const SEED: Seed = {
  self: first,
  pcs: [{ id: second, name: 'Notebook' }, { id: first, name: 'Tower' }, { id: employee, name: 'Anna PC', personId: 'per_anna0001' }, { id: pcId(T - 4_000_000), name: 'Dead', revoked: T }, { id: pcId(T - 9_000_000), name: 'Employer', employer: true }],
  phones: [{ id: 'dev_phone2', name: 'Pixel', pairedAt: T + 700 }, { id: 'dev_phone1', name: 'Galaxy', pairedAt: T + 600 }, { id: 'dev_phonex', name: 'Gone', pairedAt: T + 650, revoked: T + 800 }],
};
