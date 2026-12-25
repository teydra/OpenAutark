// Whether a member's PC is only their seat at the company they work for. On a seat what they note for themselves is about
// that work: their shared to-dos go to the company as theirs (employee.ts goesBack), their private ones rest on its PC
// unread (kinds/area.ts). A company of their own keeps all of it to itself.
// Theirs is a company that holds agents or tasks from outside the company they joined: from before the first of their PCs
// joined, or made on a PC of theirs that was not in it by then – one accepted later, or one at home that never joined and
// shares its rows with a PC that did. Their PCs share one company, so one such PC makes it theirs on all of them, and it
// stays theirs also when what showed it is deleted.
// When they joined is read from their own PCs' rows, never from the rows of the company's PCs (own-room.ts joinedAt).
// Unknown counts as theirs: a to-do that stayed home can still be sent, one that went cannot be taken back.
// Owns: the answer. Never: what goes or is marked because of it.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import { removedHere } from '../removed-here.ts';
import { heldOwn, joinedAt } from './own-room.ts';

/** kv: the person held a company of their own before they joined one. */
const HELD = 'sync.own_company';
const KEY = 'held';

export function seatAt(db: Db, now = Date.now()): boolean {
  const kv = new KvRepo(db);
  if (kv.has(HELD, KEY)) return false;
  // The person's PCs, this one among them, and whether a PC of the company accepted it.
  const pcs = db.all<Pc>(
    `SELECT pc.n, pc.self, pc.added_at AS at, pc.added_by AS by, json_extract(there.allow, '$.joinedAs') IN ('employee', 'colleague') AS company
       FROM devices me JOIN devices pc ON pc.user_n = me.user_n LEFT JOIN devices there ON there.n = pc.added_by
      WHERE me.self = 1 AND pc.kind = 'pc' AND pc.n IS NOT NULL`);
  const mine = joinedAt(db);
  const joined = [mine, ...pcs.filter((pc) => pc.company && pc.at !== null).map((pc) => Number(pc.at))].filter((at) => at !== undefined);
  if (!joined.length) return false;
  // The last of all to join: also one that another PC of theirs accepted.
  const last = Math.max(...joined, ...pcs.filter((pc) => pc.by !== null && pc.at !== null).map((pc) => Number(pc.at)));
  if (!heldOwn(db, Math.min(...joined)) && !heldOwn(db, outside(pcs, mine, last))) return true;
  kv.set(HELD, KEY, true, now);
  return false;
}

/** What the company says of itself counts on this PC (devices/company-card.ts): it is only a seat there, and still belongs to it. */
export const underCompany = (db: Db): boolean => !removedHere(db) && seatAt(db);

interface Pc { n: number; self: number; at: number | null; by: number | null; company: number | null }

/**
 * Until when what each of the person's PCs made is from outside the company: its own join – for one accepted by another PC of
 * theirs not before that one's, for one nobody is known to have accepted (it founded a company at home) the `last` of all.
 */
function outside(pcs: readonly Pc[], mine: number | undefined, last: number): Map<number, number> {
  const theirs = new Map(pcs.map((pc) => [pc.n, pc]));
  const since = (pc: Pc, seen: readonly number[]): number => {
    if (pc.self && mine !== undefined) return mine;
    if (pc.by === null || pc.at === null || seen.includes(pc.n)) return last;
    const by = theirs.get(pc.by);
    return by ? Math.max(Number(pc.at), since(by, [...seen, pc.n])) : Number(pc.at);
  };
  return new Map(pcs.map((pc) => [pc.n, since(pc, [])]));
}
