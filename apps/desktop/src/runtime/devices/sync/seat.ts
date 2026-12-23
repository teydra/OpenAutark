// Whether a member's PC is only their seat at the company they work for. On a seat what they note for themselves is about
// that work: their shared to-dos go to the company as theirs (employee.ts goesBack), their private ones rest on its PC
// unread (kinds/area.ts). A company of their own keeps all of it to itself.
// Theirs is a company that held something before it came to the company they joined: agents or tasks from before the first
// of their PCs joined, or that a PC of theirs brought along when it was accepted later. Their PCs share one company, so one
// such PC makes it theirs on all of them, and it stays theirs also when what showed it is deleted.
// When they joined is read from their own PCs' rows, never from the rows of the company's PCs (own-room.ts joinedAt).
// Unknown counts as theirs: a to-do that stayed home can still be sent, one that went cannot be taken back.
// Owns: the answer. Never: what goes or is marked because of it.

import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import { heldOwn, joinedAt } from './own-room.ts';

/** kv: the person held a company of their own before they joined one. */
const HELD = 'sync.own_company';
const KEY = 'held';

export function seatAt(db: Db, now = Date.now()): boolean {
  const kv = new KvRepo(db);
  if (kv.has(HELD, KEY)) return false;
  // The person's PCs that another one accepted, this one among them, and whether that was a PC of the company (else one of theirs).
  const pcs = db.all<{ id: string; n: number; at: number; company: number | null }>(
    `SELECT pc.id, pc.n, pc.added_at AS at, json_extract(there.allow, '$.joinedAs') IN ('employee', 'colleague') AS company
       FROM devices me JOIN devices pc ON pc.user_n = me.user_n LEFT JOIN devices there ON there.n = pc.added_by
      WHERE me.self = 1 AND pc.kind = 'pc' AND pc.added_by IS NOT NULL AND pc.added_at IS NOT NULL`);
  const joined = [joinedAt(db), ...pcs.filter((pc) => pc.company).map((pc) => Number(pc.at))].filter((at) => at !== undefined);
  if (!joined.length) return false;
  if (!heldOwn(db, Math.min(...joined)) && !pcs.some((pc) => heldOwn(db, Number(pc.at), pc))) return true;
  kv.set(HELD, KEY, true, now);
  return false;
}
