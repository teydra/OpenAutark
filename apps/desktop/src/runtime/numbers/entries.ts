// The door's entries (types.ts) from the one source of each fact: a user's number from `users`, its name, title, manager,
// role and status from the person's or agent's own row; a device's from its `devices` row. Nothing here is a copy.
// Owns: that assembly. Never: writes.

import { json, type Db } from '../db/database.ts';
import { OWNER_REF, deviceRows, selfNumbers, userRows, type DeviceRow, type UserRow } from './store.ts';
import type { DeviceEntry, UserEntry } from './types.ts';

interface PersonRow { id: string; name: string; title: string; manager_id: string | null; scopes: string; status: string }
interface AgentRow { id: string; name: string; role: string; manager_id: string | null; person_manager_id: string | null; archived_at: number | null }

/**
 * Every user with its record's facts; `ownerName`: this device's person's name from the profile (the owner's row keeps
 * none); `self`: this device's user number. P5: a device that joined as a member's (numbers.join) holds the company's list,
 * in which `human` is the company's CEO, whose record lives on the CEO's devices – that entry reads as the CEO, and this
 * device's own user, whose record has not arrived, is named by this device's own person record (the profile) as a member.
 * One company (02.12.2026): a user whose record is not on this device – the CEO and the colleagues on a member's device, a
 * member's own agents on a CEO's – is named by what its record said as it arrived (store.ts Facts), never by its id. On
 * a member's device its rows are in its person's terms – `human` is that member, `owner` the CEO (access.ts on the
 * perspective): a manager is read so.
 */
export function userEntries(db: Db, ownerName?: string, self?: number): UserEntry[] {
  const rows = userRows(db);
  if (!rows.length) return [];
  const people = new Map(db.all<PersonRow>('SELECT id, name, title, manager_id, scopes, status FROM people').map((row) => [row.id, row]));
  const agents = new Map(db.all<AgentRow>('SELECT id, name, role, manager_id, person_manager_id, archived_at FROM agents').map((row) => [row.id, row]));
  const numberOf = new Map(rows.map((row) => [row.ref, row.n]));
  const owner = numberOf.get(OWNER_REF);
  const mine = self ?? owner;
  const myName = ownerName?.trim() || people.get(OWNER_REF)?.name.trim();
  const member = memberRow(rows.find((row) => row.n === mine), people);
  const managerOf = (ref: string | null | undefined): number | undefined => (!ref || ref === 'owner' ? owner : ref === OWNER_REF && member ? mine : numberOf.get(ref));
  return rows.map((row): UserEntry => {
    const base = { n: row.n, ref: row.ref, kind: row.kind, addedAt: row.addedAt };
    const person = people.get(row.ref);
    const facts = row.facts;
    if (row.ref === OWNER_REF) {
      if (row.n !== mine) return { ...base, name: facts?.name || 'CEO', role: 'ceo', title: facts?.title || 'CEO', status: 'active' }; // a member's device: the company's CEO
      return { ...base, name: myName || 'CEO', role: 'ceo', title: person?.title || 'CEO', status: 'active' };
    }
    if (row.n === mine && !person && !agents.has(row.ref)) return { ...base, name: myName || facts?.name || 'Me', role: facts?.role ?? 'member', ...(facts?.title ? { title: facts.title } : {}), status: 'active' };
    if (person) {
      const ceo = json<{ role?: unknown }>(person.scopes, {}).role === 'ceo';
      const manager = managerOf(person.manager_id);
      return {
        ...base, name: person.name, role: ceo ? 'ceo' : 'member', ...(person.title ? { title: person.title } : {}),
        ...(manager !== undefined && manager !== row.n ? { manager } : {}), status: person.status === 'revoked' ? 'removed' : 'active',
      };
    }
    const agent = agents.get(row.ref);
    if (agent) {
      const manager = managerOf(agent.manager_id ?? agent.person_manager_id);
      return {
        ...base, name: agent.name, role: 'member', ...(agent.role ? { title: agent.role } : {}),
        ...(manager !== undefined && manager !== row.n ? { manager } : {}), status: agent.archived_at !== null ? 'archived' : 'active',
      };
    }
    if (facts) return { ...base, name: facts.name, role: facts.role, ...(facts.title ? { title: facts.title } : {}), status: facts.status }; // its record lives elsewhere
    return { ...base, name: row.ref, role: 'member', status: 'removed' }; // its record is gone; the number stays its own
  });
}

/** Whether `row` – this device's user – is a member: rows here are then in that member's terms (`human` is the member). */
function memberRow(row: UserRow | undefined, people: ReadonlyMap<string, Pick<PersonRow, 'scopes'>>): boolean {
  if (!row || row.ref === OWNER_REF) return false;
  const person = people.get(row.ref);
  return (person ? json<{ role?: unknown }>(person.scopes, {}).role : row.facts?.role) !== 'ceo';
}

/** This device's user is a member (one company: a member's device keeps its rows in its person's terms – access.ts). */
export function memberHere(db: Db): boolean {
  const self = selfNumbers(db);
  const row = self ? userRows(db).find((entry) => entry.n === self.user) : undefined;
  if (!row || row.ref === OWNER_REF) return false;
  const person = db.get<{ scopes: string }>('SELECT scopes FROM people WHERE id = ?', [row.ref]);
  return memberRow(row, new Map(person ? [[row.ref, person]] : []));
}

const KIND: Record<string, DeviceEntry['kind']> = { pc: 'pc', phone: 'phone', browser: 'web' };

/** A numbered devices row as an entry. */
export function deviceEntry(row: DeviceRow & { n: number }, ownerN: number): DeviceEntry {
  return {
    n: row.n, user: row.user ?? ownerN, kind: KIND[row.kind] ?? 'web', name: row.name, key: row.key, commOnly: row.commOnly,
    ...(row.addedBy !== undefined ? { addedBy: row.addedBy } : {}), addedAt: row.addedAt ?? row.pairedAt ?? 0,
    ...(row.removedAt !== undefined ? { removedAt: row.removedAt } : {}), ref: row.id,
    ...(row.security ? { security: row.security } : {}), ...(row.securityAt !== undefined ? { securityAt: row.securityAt } : {}),
  };
}

/** Every numbered device (removed ones on request). */
export function deviceEntries(db: Db, ownerN: number, withRemoved = false): DeviceEntry[] {
  return deviceRows(db, { numbered: true })
    .filter((row): row is DeviceRow & { n: number } => row.n !== undefined && (withRemoved || row.removedAt === undefined))
    .map((row) => deviceEntry(row, ownerN));
}
