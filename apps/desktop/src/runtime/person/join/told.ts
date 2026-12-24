// What a new device asks everybody else who answered before it takes the one that proved the digits (My ID, joining): "do you
// know that this one was removed?" The older device cannot know it itself while it was off, and it would let in a device that is
// then in no list but its own.
// The answer holds everything to check it alone: the ways from the first device to the one that removed and to the one that is
// out, and the removal. Anybody who answers may say it, also a device that was kicked out: it can spoil a join, no more.
// Owns: the answer, both ways. Never: who is asked, how many and how long (run.ts), and what the list says at the end
// (shared/person/taking.ts joinList reads the same answers once more).

import { begun, cannotJoin, chainOf, entryOk, joined, MAX_LINKS, noticeFor, type Entries, type Entry, type Open, type Verify } from '../../../shared/person/index.ts';

/** Two ways of the longest length and the removal. */
const MOST = 2 * MAX_LINKS + 2;
/** How long such an answer may be, before it is read. */
export const TOLD = 60_000;

/** What a device with the list `held` answers about `key`; empty: it knows of no removal. */
export function goneOf(held: Entries, key: string): Entry[] {
  const notice = noticeFor(held, key);
  return notice ? [...new Set<Entry>([...notice.chain, ...(chainOf(held, key) ?? []), notice.removal])] : [];
}

/** Whether that answer proves that `by` is out of the My ID `root`. A single wrong entry, and it counts as none. */
export function saysOut(answer: unknown, { root, by }: { root: string; by: string }, verify: Verify): boolean {
  if (!Array.isArray(answer) || answer.length < 2 || answer.length > MOST) return false;
  const entries: Entry[] = [];
  for (const value of answer) {
    const entry = entryOk(value, verify);
    if (!entry || entry.root !== root) return false;
    entries.push(entry);
  }
  const opens = entries.filter((entry): entry is Open => entry.t === 'open');
  return opens.length === 1 && cannotJoin(joined(begun(opens[0]!), entries), by) === 'removed';
}
