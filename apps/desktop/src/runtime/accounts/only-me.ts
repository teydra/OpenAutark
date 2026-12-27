// 24.12.2026 (5.1.25): whose alone a plan login is. "Only me" (Account.thisPcOnly) said "not the members'", which names nobody
// once a company has several CEOs. So the choice itself is kept with the row and travels with it: `accounts.only_for`
// (migration 158), as JSON the person it is kept to, by their users ref, and when that was chosen.
//   Everyone  thisPcOnly off
//   CEOs      thisPcOnly on, nobody named: the members' devices do not have it, every CEO's PC does
//   Only me   thisPcOnly on and a person named: their own PCs alone
// Between two PCs the choice goes by its own time, not by the newer row (onlyWord): a change of the plan's name made on a PC
// that had not heard of it takes nothing back. `at` 0 is no choice, only what was so when this came (switches.ts ownAtFirst).
// `was` names whom an opened plan was kept to, so they can keep it to themselves again on every PC of theirs.
// Owns: reading that word, whose of two rows is right about it, and how a removal says whose it is. Never: who may say it
// (switches.ts), who gets the row (devices/sync/access.ts), or a write.

import type { Account } from '../../shared/model/providers.ts';
import type { Db, Row } from '../db/database.ts';

export type OnlyFor = NonNullable<Account['onlyFor']>;

/** What a row's `only_for` says; undefined: nothing was chosen yet, or it cannot be read. */
export function wordOf(value: unknown): OnlyFor | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const { ref, was, at } = JSON.parse(value) as Record<string, unknown>;
    if (typeof at !== 'number' || !Number.isFinite(at)) return undefined;
    return { ...(typeof ref === 'string' && ref ? { ref } : {}), ...(typeof was === 'string' && was ? { was } : {}), at };
  } catch { return undefined; }
}

/** The person a plan is kept to; undefined: nobody alone. */
export const keptTo = (account: Pick<Account, 'thisPcOnly' | 'onlyFor'>): string | undefined => (account.thisPcOnly ? account.onlyFor?.ref : undefined);

/** keptTo of a row, as the table holds it and as it travels. */
export const rowKeptTo = (row: Readonly<Record<string, unknown>> | undefined | null): string | undefined => (row?.this_pc_only ? wordOf(row.only_for)?.ref : undefined);

/** Whether the choice `there` was made after the one `here`; one that says nothing is the oldest. */
export const chosenLater = (there: unknown, here: unknown): boolean => (wordOf(there)?.at ?? -1) > (wordOf(here)?.at ?? -1);

/**
 * What stays of this PC's own row `here` when a linked PC's newer row `there` arrives: the later choice. Undefined: `there`
 * is right as it is. An app from before this names no choice at all (`only_for` is not in its row), so it cannot open a plan
 * that is kept to a person; where nobody chose yet (`at` 0), its switch counts as it always did.
 */
export function onlyWord(here: Row, there: Row): Row | undefined {
  const [mine, theirs] = [wordOf(here.only_for), wordOf(there.only_for)];
  if (!mine || (theirs && theirs.at >= mine.at)) return undefined;
  if (!theirs && mine.at === 0 && !there.this_pc_only) return undefined;
  if (theirs || mine.ref) return { this_pc_only: here.this_pc_only, only_for: here.only_for };
  return there.only_for === null ? { only_for: here.only_for } : undefined; // opened: what the other says about the members stands
}

/** A plan's row as it was changed `here`, with the choice of `there`, a row that is older but whose choice is the later one. */
export const withWord = (here: Readonly<Record<string, unknown>>, there: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  ({ ...here, this_pc_only: there.this_pc_only, only_for: there.only_for });

/**
 * What the change list keeps of a plan's removal (feed.ts `h`, which says nothing else about a line that is gone): the person
 * who made it, by their users ref. One that names nobody is a withdrawal from a CEO's PC or an older app's, and takes no plan
 * from its owner. It holds only while the line is gone: one that came back keeps it until it is written again.
 */
export const removalMark = (who: unknown): string => (typeof who === 'string' && who ? `by:${who}` : '');
export const removedBy = (h: string): string | undefined => (h.startsWith('by:') ? h.slice(3) : undefined);

/** How many removed plans a PC asks for again. */
const GONE = 200;

/**
 * The plans the person's other PCs are asked for once more by their id, with the first app that knows the word: the ones here
 * without it, as an older app took the row and passed over the word, and the last ones removed here, as a plan kept to the
 * person is withdrawn from another CEO's PC, and an older app took that for a removal.
 */
export function plansToAsk(db: Db): string[] {
  return [
    ...db.all<{ id: string }>("SELECT id FROM accounts WHERE auth = 'cli' AND this_pc_only = 1 AND only_for IS NULL"),
    ...db.all<{ id: string }>("SELECT id FROM feed WHERE kind = 'accounts' AND gone = 1 ORDER BY at DESC LIMIT ?", [GONE]),
  ].map(({ id }) => id);
}
