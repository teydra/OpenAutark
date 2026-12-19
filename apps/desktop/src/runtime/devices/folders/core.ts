// The one set of rules by which copies of a file on several members stay the same (folder sync, CEO 19.12.2026: "as simple
// as possible, reliability over features"). Pure: it compares what every member says it holds and knows nothing of devices,
// folders, disks or who uses it.
// A member writes one row per path: the content it holds (sha256, '' = deleted) and a version vector – per member and run of
// its app a count that only goes up (Count), the fingerprint of the last common state for any number of members. No clock
// decides anything; a version's time and size are only shown.
// - new, changed or deleted on one member, untouched on the others: its version saw theirs, they take it (step).
// - changed on two members apart: neither saw the other – a conflict: nobody moves until someone decides (heads > 1).
//   Deleted on one and changed on the other is the same.
// - a decision is a version that saw every version shown (decided); a change made meanwhile was not shown, so it stays
//   beside the decision and the conflict is there anew. Two members deciding differently apart are a conflict again.
// - linking: a file is born with a mark of its content, so equal copies are equal at once, and a copy as it was linked gives
//   way to what grew out of that same content – never to a deletion made without knowing that copy: linking deletes nothing.
// Owns: these rules. Never: reads, writes, sends or names a device.

import { createHash } from 'node:crypto';
import path from 'node:path';
import { dominates, joinVv, type Vv } from '../files/hooks.ts';

export type { Vv } from '../files/hooks.ts';

/** What a member holds at a path: sha '' = deleted there; `size` and `at` (the file's own time) are shown, never compared. */
export interface Row { sha: string; size: number; at: number; vv: Vv }
/** The rows of one path by member. */
export type Rows = ReadonlyMap<string, Row>;
/** A version nobody has gone beyond, and who holds it. */
export interface Head extends Row { members: string[] }

const birthMark = (sha: string): string => `x${sha.slice(0, 16)}`;

/** Whether `row` is a copy as it was born or linked: its content's mark and one count, no change since. */
const asLinked = (row: Row): boolean => row.sha !== '' && Object.keys(row.vv).length === 2
  && row.vv[birthMark(row.sha)] === 1 && Object.values(row.vv).every((n) => n === 1);

/** Whether `a` came after `b`. */
function after(a: Row, b: Row): boolean {
  if (dominates(a.vv, b.vv)) return true;
  return a.sha !== '' && a.sha !== b.sha && asLinked(b) && a.vv[birthMark(b.sha)] !== undefined;
}

/** The newest versions of a path, one per content, ordered by member: one = settled, more = a conflict. */
export function heads(rows: Rows): Head[] {
  const all = [...rows].sort(([a], [b]) => (a < b ? -1 : 1));
  const last = all.filter(([, row]) => !all.some(([, other]) => dominates(other.vv, row.vv)));
  const out = new Map<string, Head>();
  for (const [member, row] of last) {
    if (last.some(([, other]) => after(other, row))) continue; // a linked copy gives way to a version still standing, not to one deleted since
    const same = out.get(row.sha);
    if (same) { same.vv = joinVv(same.vv, row.vv); same.members.push(member); } else out.set(row.sha, { ...row, members: [member] });
  }
  return [...out.values()];
}

/** What member `me` has to do at a path: take a version, remove its file, wait for a decision, or nothing. */
export type Step = { do: 'nothing' } | { do: 'take' | 'remove'; head: Head } | { do: 'wait'; heads: Head[] };

export function step(rows: Rows, me: string): Step {
  const versions = heads(rows);
  if (versions.length > 1) return { do: 'wait', heads: versions };
  const head = versions[0];
  const mine = rows.get(me);
  if (!head || head.sha === (mine?.sha ?? '')) return { do: 'nothing' };
  return { do: head.sha ? 'take' : 'remove', head };
}

const joined = (rows: Iterable<Row>): Vv => [...rows].reduce<Vv>((vv, row) => joinVv(vv, row.vv), {});

/**
 * What a member counts a change as. `name` begins with eight characters of its own and is a new one at every start, `n` goes up
 * with every change of that run and is never 1: no two changes count alike, also when all the member knew came back from a
 * backup, or another version took the place of one it had counted.
 */
export interface Count { name: string; n: number }
/**
 * Names in a vector from which on a member goes on under one it has there: every device refuses a row with 1000. A file
 * changed in that many runs is the one case where a change after a backup of everything can count like one made before.
 */
const MANY = 500;

function bump(vv: Vv, { name, n }: Count): Vv {
  const names = Object.keys(vv);
  const old = names.length < MANY || names.includes(name) ? undefined : names.find((one) => one.length === name.length && one.startsWith(name.slice(0, 8)));
  return old ? { ...vv, [old]: vv[old] + 1 } : { ...vv, [name]: n };
}

/** The vector of the content `sha` ('' = gone) that member `me` found at a path where its row says something else. */
export function found(rows: Rows, me: string, count: Count, sha: string): Vv {
  const mine = rows.get(me);
  const all = [...rows.values()];
  const equal = all.filter((row) => row.sha === sha);
  if (!mine) {
    if (equal.length && sha) return joined(equal); // it holds what others hold
    const gone = all.length > 0 && all.every((row) => row.sha === '');
    return bump({ ...(gone ? joined(all) : {}), [birthMark(sha)]: 1 }, { ...count, n: 1 }); // only deletions are known: it comes back
  }
  const taken = equal.filter((row) => after(row, mine));
  if (taken.length) return joined(taken); // a version placed here whose row was not written any more (a crash)
  return bump(joined(all.filter((row) => row.sha === mine.sha)), count); // only what is the same as mine: a version not placed here was not seen
}

const lostMark = (sha: string): string => `l${sha.slice(0, 16)}`;

/** The vector of the decision for `sha` over exactly the rows that were shown; it names the contents that lost. */
export function decided(shown: Rows, count: Count, sha: string): Vv {
  const vv = bump(joined(shown.values()), count);
  for (const row of shown.values()) if (row.sha && row.sha !== sha) vv[lostMark(row.sha)] = 1;
  return vv;
}

/** Whether the content `sha` lost a decision on the way to `head`: whoever holds it keeps it recoverable for longer. */
export const lost = (head: Row, sha: string): boolean => head.vv[lostMark(sha)] !== undefined;

/** What a decision refers to: the rows as they were shown; any change of them gives another one. */
export function token(rows: Rows): string {
  const plain = [...rows].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([member, row]) => [member, row.sha, Object.entries(row.vv).sort(([a], [b]) => (a < b ? -1 : 1))]);
  return createHash('sha256').update(JSON.stringify(plain)).digest('hex').slice(0, 24);
}

/** "notes.md" → "notes (Laptop 2026-12-19 10.36).md": the second version's name when both are kept – from the version, so every member that decides names it the same. */
export function secondName(rel: string, device: string, at: number): string {
  const cut = rel.lastIndexOf('/') + 1;
  const { name, ext } = path.posix.parse(rel.slice(cut));
  const from = device.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'another device';
  const when = new Date(at).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
  return `${rel.slice(0, cut)}${name} (${from} ${when})${ext}`;
}
