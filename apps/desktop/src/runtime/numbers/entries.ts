// The door's entries (types.ts) from the one source of each fact: a user's number from `users`, its name, title, manager,
// role and status from the person's or agent's own row; a device's from its `devices` row. Nothing here is a copy.
// Owns: that assembly. Never: writes.

import { json, type Db } from '../db/database.ts';
import { OWNER_REF, deviceRows, userRows, type DeviceRow } from './store.ts';
import type { DeviceEntry, UserEntry } from './types.ts';

interface PersonRow { id: string; name: string; title: string; manager_id: string | null; scopes: string; status: string }
interface AgentRow { id: string; name: string; role: string; manager_id: string | null; person_manager_id: string | null; archived_at: number | null }

/**
 * Every user with its record's facts; `ownerName`: this device's person's name from the profile (the owner's row keeps
 * none); `self`: this device's user number. P5: a device that joined as a member's (numbers.join) holds the company's list,
 * in which `human` is the company's CEO, whose record lives on the CEO's devices – that entry reads as the CEO, and this
 * device's own user, whose record has not arrived, is named by this device's own person record (the profile) as a member.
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
  const managerOf = (ref: string | null | undefined): number | undefined => (ref ? numberOf.get(ref === 'owner' ? OWNER_REF : ref) : owner);
  return rows.map((row): UserEntry => {
    const base = { n: row.n, ref: row.ref, kind: row.kind, addedAt: row.addedAt };
    const person = people.get(row.ref);
    if (row.ref === OWNER_REF) {
      if (row.n !== mine) return { ...base, name: 'CEO', role: 'ceo', title: 'CEO', status: 'active' }; // a member's device: the company's CEO
      return { ...base, name: myName || 'CEO', role: 'ceo', title: person?.title || 'CEO', status: 'active' };
    }
    if (row.n === mine && !person && !agents.has(row.ref)) return { ...base, name: myName || 'Me', role: 'member', status: 'active' };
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
    return { ...base, name: row.ref, role: 'member', status: 'removed' }; // its record is gone; the number stays its own
  });
}

const KIND: Record<string, DeviceEntry['kind']> = { pc: 'pc', phone: 'phone', browser: 'web' };

/** A numbered devices row as an entry. */
export function deviceEntry(row: DeviceRow & { n: number }, ownerN: number): DeviceEntry {
  return {
    n: row.n, user: row.user ?? ownerN, kind: KIND[row.kind] ?? 'web', name: row.name, key: row.key, commOnly: row.commOnly,
    ...(row.addedBy !== undefined ? { addedBy: row.addedBy } : {}), addedAt: row.addedAt ?? row.pairedAt ?? 0,
    ...(row.removedAt !== undefined ? { removedAt: row.removedAt } : {}), ref: row.id,
  };
}

/** Every numbered device (removed ones on request). */
export function deviceEntries(db: Db, ownerN: number, withRemoved = false): DeviceEntry[] {
  return deviceRows(db, { numbered: true })
    .filter((row): row is DeviceRow & { n: number } => row.n !== undefined && (withRemoved || row.removedAt === undefined))
    .map((row) => deviceEntry(row, ownerN));
}
