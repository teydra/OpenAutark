// The company's people on a member's own PC (5.1.58). The people table never travels to an employee's PC
// (devices/sync/tables.ts), so its people.list held the person alone and a chat with the CEO showed "Former colleague".
// The users list does travel, with everyone's name; the CEO's picture comes with the company card
// (devices/company-card.ts), which keeps it here. Removed people stay, so their old lines keep their name.
// Owns: those read-only rows, in this person's terms (`owner`: the CEO), and the CEO as the card last said. Never: a row
// in people, the person themselves, or rows on a CEO's PC (its people rows sync).

import type { Avatar } from '../../shared/model/org.ts';
import { DEFAULT_PERSON_SCOPES, OWNER_ALIAS, type Person } from '../../shared/model/people.ts';
import type { Db } from '../db/database.ts';
import { employerPeople } from '../devices/company-facts.ts';
import { joinedAt } from '../devices/sync/own-room.ts';
import { memberHere } from '../numbers/entries.ts';
import { OWNER_REF, selfNumbers, userRows } from '../numbers/store.ts';
import { defaultAvatar } from '../org/avatar.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'company.card';
const KEY = 'ceo';

/** The CEO as the company's PC named them; `avatar` null: that PC has no picture of them. */
export interface CompanyCeo { name: string; avatar: Avatar | null }
/** …with the PC that said it, the version it had there and the joining it belongs to (sync/own-room.ts joinedAt). */
export type KeptCeo = CompanyCeo & { from: string; l: number; at: number; joined?: number };

/** What the card last said, as long as it is about the company this PC joined. */
export function keptCeo(db: Db): KeptCeo | undefined {
  const kept = new KvRepo(db).get<KeptCeo>(NS, KEY);
  return kept && kept.joined === joinedAt(db) ? kept : undefined;
}

export function keepCeo(db: Db, ceo: Omit<KeptCeo, 'joined'>): void {
  new KvRepo(db).set(NS, KEY, { ...ceo, joined: joinedAt(db) }, Date.now());
}

/** The company's people as a linked PC lists them; elsewhere only what an old app stored (devices/company-facts.ts). */
export function companyPeople(db: Db): Person[] {
  const told = employerPeople({ db });
  if (!memberHere(db)) return told;
  const self = selfNumbers(db)?.user;
  const ceo = keptCeo(db);
  const listed = userRows(db).flatMap((row): Person[] => {
    if (row.kind !== 'human' || row.n === self) return [];
    const first = row.ref === OWNER_REF; // the company's CEO, whom this PC calls `owner`
    const id = first ? OWNER_ALIAS : row.ref;
    const before = told.find((person) => person.id === id);
    const name = (first && ceo?.name) || row.facts?.name || before?.name || (first ? 'CEO' : '');
    if (!name) return [];
    const role = first || row.facts?.role === 'ceo' ? 'ceo' : 'member';
    return [{
      id, name, title: row.facts?.title || before?.title || (role === 'ceo' ? 'CEO' : ''),
      avatar: (first && ceo?.avatar) || defaultAvatar(row.ref, name), // the company's own id picks the colour, as there
      status: row.facts?.status === 'removed' ? 'revoked' : 'active', owner: false, role,
      scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0, fromEmployer: true,
    }];
  });
  const known = new Set(listed.map((person) => person.id));
  return [...listed, ...told.filter((person) => !known.has(person.id))];
}
