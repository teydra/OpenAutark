// Who belongs to a person's devices (My ID, 23.12.2026): the rule over the entries of entries.ts.
// 1. Ever in is every device with a chain of `add` from the first one. Removals play no part here.
// 2. A `remove` counts when its signer was ever in, also when the signer is out by now. It takes out the keys it names and
//    everything they let in, further and further down; the walk stops at the signer and at the keys it says stay.
// 3. A `leave` takes out the one who signs it, nobody else.
// 4. In is ever in, minus all of that.
// Nothing asks for the order, so the same entries give the same list everywhere, without a question and without a conflict.
// A device that dropped out comes back with a new key only; a key that is out stays out.
// A list has one `open`, the one it began with. R's private half should be gone after the first signature; whoever kept it
// could otherwise begin the list a second time, with a device that no removal ever reaches.
// A list that reaches a limit is finished: it takes nothing more and nobody is let in or trusted by it (runtime/person).
// Cutting off by arrival instead would leave good devices with different lists for good. A finished list goes to nobody, so no
// device signs the entry that would finish its own list: roomIn for an `add`, mayRemove for a `remove`.
// A list is always closed: every signer in it was ever in. So a device hands over its whole list, never a part.
// Owns: the rule, joining two lists, the limits. Never: checks a signature (entries.ts), decides from whom (taking.ts).

import { idOf, MAX_ADDS, type Add, type Entry, type Open, type Remove } from './entries.ts';

/** Removals one device may sign; the one that reaches it finishes this My ID. */
export const MAX_REMOVALS = 50;
/** Removals in the whole list; reaching it finishes this My ID too. Without it 199 made-up devices could fill every disk. */
export const MAX_REMOVALS_ALL = 400;

/** The entries of one person as a device holds them, each checked and of one R. Made by `begun`, `joined` and `restored` only. */
export type Entries = readonly Entry[];

/** Every device with those it let in, in the order the entries stand. */
export function letIn(entries: Entries): Map<string, Add[]> {
  const lets = new Map<string, Add[]>();
  for (const entry of entries) if (entry.t === 'add') { const own = lets.get(entry.by); if (own) own.push(entry); else lets.set(entry.by, [entry]); }
  return lets;
}

export const openOf = (entries: Entries): Open | undefined => entries.find((entry): entry is Open => entry.t === 'open');

/** Every device with a chain of `add` from `first`, each with the entry that reached it (the first one: none), nearest first. */
function reached(first: string, lets: Map<string, Add[]>): Map<string, Add | undefined> {
  const found = new Map<string, Add | undefined>([[first, undefined]]);
  for (const key of found.keys()) for (const add of lets.get(key) ?? []) if (!found.has(add.key)) found.set(add.key, add); // a Map also walks what is added meanwhile
  return found;
}

/** Everyone `removal` takes out, whoever is in or out already. */
export function effectOf(removal: Pick<Remove, 'by' | 'out' | 'stay'>, lets: Map<string, Add[]>): Set<string> {
  const stop = new Set([removal.by, ...removal.stay]);
  const gone = new Set(removal.out);
  for (const key of gone) for (const add of lets.get(key) ?? []) if (!stop.has(add.key)) gone.add(add.key);
  return gone;
}

export type Finish = 'devices' | 'removals';
/** `finished`: this list reached a limit. Then `in` is only what it last said, and nobody in it may be trusted any more. */
export interface Standing { root: string; first: string; ever: ReadonlySet<string>; in: ReadonlySet<string>; finished?: Finish }

/** Who was ever in, who is in, and whether the list is finished. */
export function standingOf(entries: Entries): Standing {
  const open = openOf(entries);
  if (!open) throw new Error('A person\'s list begins with its first device.');
  const lets = letIn(entries);
  const ever = new Set(reached(open.key, lets).keys());
  const now = new Set(ever);
  for (const entry of entries) {
    if (entry.t === 'leave') now.delete(entry.by);
    else if (entry.t === 'remove') for (const key of effectOf(entry, lets)) now.delete(key); // its signer was ever in, or `joined` had left it out
  }
  const finished = limits(entries).reached();
  return { root: open.root, first: open.key, ever, in: now, ...(finished ? { finished } : {}) };
}

/** Counts what a list holds against its limits, entry by entry. */
function limits(entries: Entries) {
  let adds = 0;
  let removals = 0;
  let most = 0;
  const signed = new Map<string, number>();
  const count = (entry: Entry): void => {
    if (entry.t === 'add') adds++;
    if (entry.t !== 'remove') return;
    removals++;
    const own = (signed.get(entry.by) ?? 0) + 1;
    signed.set(entry.by, own);
    most = Math.max(most, own);
  };
  for (const entry of entries) count(entry);
  const reached = (): Finish | undefined => (adds >= MAX_ADDS ? 'devices' : most >= MAX_REMOVALS || removals >= MAX_REMOVALS_ALL ? 'removals' : undefined);
  return { count, reached, adds: () => adds, removals: () => removals, by: (key: string) => signed.get(key) ?? 0 };
}

export const finishOf = (entries: Entries): Finish | undefined => limits(entries).reached();
/** How many more devices may be let in before this My ID is finished; the one that would finish it is not counted. */
export const roomIn = (entries: Entries): number => (finishOf(entries) ? 0 : MAX_ADDS - 1 - limits(entries).adds());

/** Whether `me` may sign one more removal without finishing this My ID with it: then the others would go on trusting the one it removes. */
export function mayRemove(entries: Entries, me: string): boolean {
  const { reached, removals, by } = limits(entries);
  return !reached() && by(me) < MAX_REMOVALS - 1 && removals() < MAX_REMOVALS_ALL - 1;
}

/** A list that begins with `open`. */
export const begun = (open: Open): Entries => [open];

/**
 * `held` with everything of `given` that belongs to it. Left out: another person's entries, a second `open`, an `add` that
 * lets the first device in again (it could make a ring), and what was signed by a device that was never in. It looks at no
 * signature: whoever keeps what comes out has checked it. The same list comes back as the same array when there is nothing
 * new, and when it is finished.
 */
export function joined(held: Entries, given: Entries): Entries {
  const open = openOf(held);
  const full = limits(held);
  if (!open || full.reached()) return held;
  const known = new Set(held.map(idOf));
  const news: Entry[] = [];
  for (const entry of given) {
    if (entry.root !== open.root || entry.t === 'open' || (entry.t === 'add' && entry.key === open.key)) continue;
    const id = idOf(entry);
    if (!known.has(id)) { known.add(id); news.push(entry); }
  }
  if (!news.length) return held;
  const lets = letIn([...held, ...news]);
  const ever = reached(open.key, lets);
  const adds = new Set(news.filter((entry) => entry.t === 'add'));
  // Nearest first, so that a list cut off at a limit is closed as well.
  const next: Entry[] = [...ever.keys()].flatMap((key) => (lets.get(key) ?? []).filter((add) => adds.has(add)));
  next.push(...news.filter((entry) => (entry.t === 'remove' || entry.t === 'leave') && ever.has(entry.by)));
  const all: Entry[] = [...held];
  for (const entry of next) {
    all.push(entry);
    full.count(entry);
    if (full.reached()) break;
  }
  return all.length === held.length ? held : all;
}

/** A list as a device stored it, each entry checked: itself when `joined` could have made it, else undefined. */
export function restored(entries: readonly Entry[]): Entries | undefined {
  const [open, ...rest] = entries;
  if (open?.t !== 'open' || new Set(entries.map(idOf)).size !== entries.length) return undefined;
  const { ever } = standingOf(entries);
  const belongs = (entry: Entry) => entry.root === open.root && entry.t !== 'open' && ever.has(entry.by) && !(entry.t === 'add' && entry.key === open.key);
  return rest.every(belongs) ? entries : undefined;
}

/** From the first device down to `key`: `open`, then the `add` of every step. The shortest way; undefined: never in. */
export function chainOf(entries: Entries, key: string): [Open, ...Add[]] | undefined {
  const open = openOf(entries);
  if (!open) return undefined;
  const found = reached(open.key, letIn(entries));
  if (!found.has(key)) return undefined;
  const chain: Add[] = [];
  for (let step = found.get(key); step; step = found.get(step.by)) chain.unshift(step);
  return [open, ...chain];
}
