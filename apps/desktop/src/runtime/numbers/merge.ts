// The one rule two devices' number lists meet by (identity-sync §3.1, "who gives numbers"), pure: both sides run it on the
// same two lists and reach the same numbers, so no second round is needed.
// - An entry is the same entry on both sides when its identity matches (a user's record ref, a device's key or row id).
// - Entries are placed by `at` (when the number was given), then identity: each takes one of the numbers the two sides gave
//   it – one nobody else claims first, the smaller first – when it is still free; else the next free number above every
//   number of both lists. So the earlier acceptance keeps a number two devices gave twice, and a number is never taken from
//   an entry that came first.
// Owns: that rule. Never: storage, stamps (restamp.ts) or I/O.

export interface Numbered { id: string; n: number; at: number }

export interface Merged {
  /** Identity → its number after the merge. */
  numbers: Map<string, number>;
  /** My numbers that moved (from → to). */
  mine: Map<number, number>;
  /** Identities of the other side that I did not have. */
  added: string[];
}

export function mergeNumbers(mine: readonly Numbered[], theirs: readonly Numbered[]): Merged {
  const entries = new Map<string, { at: number; candidates: number[] }>();
  for (const entry of [...mine, ...theirs]) {
    const known = entries.get(entry.id);
    if (!known) entries.set(entry.id, { at: entry.at, candidates: [entry.n] });
    else { known.at = Math.min(known.at, entry.at); if (!known.candidates.includes(entry.n)) known.candidates.push(entry.n); }
  }
  const claims = new Map<number, number>();
  for (const { candidates } of entries.values()) for (const n of candidates) claims.set(n, (claims.get(n) ?? 0) + 1);
  let ceiling = Math.max(0, ...[...claims.keys()]);
  const taken = new Set<number>();
  const numbers = new Map<string, number>();
  const order = [...entries].sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : a > b ? 1 : 0));
  for (const [id, { candidates }] of order) {
    const sorted = [...candidates].sort((a, b) => a - b);
    const pick = sorted.find((n) => !taken.has(n) && claims.get(n) === 1) ?? sorted.find((n) => !taken.has(n)) ?? ++ceiling;
    taken.add(pick);
    numbers.set(id, pick);
  }
  const moved = new Map<number, number>();
  for (const entry of mine) { const now = numbers.get(entry.id)!; if (now !== entry.n) moved.set(entry.n, now); }
  const have = new Set(mine.map((entry) => entry.id));
  return { numbers, mine: moved, added: [...new Set(theirs.map((entry) => entry.id))].filter((id) => !have.has(id)) };
}
