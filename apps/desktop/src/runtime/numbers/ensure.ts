// Numbers for every user and device that has none yet, in one transaction – the converter of identity-sync §4 as built
// (30.11.2026): migration 121 runs it once over an installation's existing rows, and each start runs it again for rows that
// arrived without a number (the sync before P6 brings people and agents as plain rows). Nothing else is renumbered: chats,
// tasks, messages, agents and people keep their ids for ever (docs/plans/identity-sync.md §4 "Built").
// The order is the same on every device that holds the same rows, so two PCs of one company in sync give the same numbers
// without talking: users – the owner first, then people and agents by creation time (ties: id); devices – the PCs by the
// time in their id (a PC's id is made at its first start, shared/ids.ts newId('dev'), so the company's first PC is 1), then
// phones and browsers by pairing time. Removed devices without a number get none, and so does a PC this device joined as an
// employee (`joinedAs: 'employee'` – the employer's PC): it gets the company's number when this PC switches to the company's
// lists (devices/sync/switch.ts, numbers.join).
// Whatever two devices still number differently is settled by merge.ts at their first link.
// Owns: that order and its one transaction. Never: changes a number that is given, or any id.

import type { Db } from '../db/database.ts';
import { OWNER_REF, addUser, deviceRows, numberDevice, userByRef } from './store.ts';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // shared/ids.ts
/** The first start of the oldest Autark (1.1.2024): an id's time before it is no time. */
const EARLIEST = Date.UTC(2024, 0, 1);

/** The time a newId('dev', time) id carries (`dev_` + 9 time + 8 random characters), undefined for any other id. */
export function idTime(id: string, now: number): number | undefined {
  const match = /^dev_([0-9a-hjkmnp-tv-z]{9})[0-9a-hjkmnp-tv-z]{8}$/.exec(id);
  if (!match) return undefined;
  let value = 0;
  for (const char of match[1]) value = value * 32 + ALPHABET.indexOf(char);
  return value >= EARLIEST && value <= now + 86_400_000 ? value : undefined;
}

interface Candidate { ref: string; kind: 'human' | 'ai'; at: number }

/** What numberMissing gave: how many users and devices, and their numbers (announced as 'numbers.changed' by the door). */
export interface Given { users: number; devices: number; given: Array<{ list: 'users' | 'devices'; n: number }> }

/** Numbers what has none (see the header). */
export function numberMissing(db: Db, now: number): Given {
  return db.tx(() => {
    let users = 0;
    const given: Given['given'] = [];
    const owner = db.get<{ created_at: number }>('SELECT created_at FROM people WHERE id = ?', [OWNER_REF]);
    if (!userByRef(db, OWNER_REF)) { given.push({ list: 'users', n: addUser(db, { ref: OWNER_REF, kind: 'human', addedAt: owner ? Number(owner.created_at) : now }) }); users++; }
    const candidates: Candidate[] = [
      ...db.all<{ id: string; created_at: number }>('SELECT id, created_at FROM people WHERE id <> ?', [OWNER_REF]).map((row) => ({ ref: row.id, kind: 'human' as const, at: Number(row.created_at) })),
      ...db.all<{ id: string; created_at: number }>('SELECT id, created_at FROM agents').map((row) => ({ ref: row.id, kind: 'ai' as const, at: Number(row.created_at) })),
    ].filter((candidate) => !userByRef(db, candidate.ref)).sort((a, b) => a.at - b.at || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
    for (const candidate of candidates) { given.push({ list: 'users', n: addUser(db, { ref: candidate.ref, kind: candidate.kind, addedAt: candidate.at }) }); users++; }

    const ownerN = userByRef(db, OWNER_REF)!.n;
    const open = deviceRows(db).filter((row) => row.n === undefined && row.removedAt === undefined && !row.employer).map((row) => {
      const pc = row.kind === 'pc';
      const at = (pc ? idTime(row.id, now) : undefined) ?? row.pairedAt ?? (row.self ? 0 : now);
      return { row, pc, at };
    }).sort((a, b) => Number(b.pc) - Number(a.pc) || a.at - b.at || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));
    let devices = 0;
    for (const { row, at } of open) {
      const user = (row.personId && userByRef(db, row.personId)?.n) || ownerN;
      const n = numberDevice(db, row.id, { user, addedAt: at }); // who accepted it then is not known
      if (n !== undefined) { given.push({ list: 'devices', n }); devices++; }
    }
    return { users, devices, given };
  });
}
