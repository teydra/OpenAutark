// A phone paired again keeps its key and gets a new row and a new number: one entry per pairing (5.1.8). Which pairing an
// entry tells of, and which of two came later, is decided here alone, so that every PC ends the same in whatever order it hears.
// Owns: these comparisons. Never: storage, or who may say so (company/rules.ts).

import type { DeviceEntry, Numbers } from './types.ts';

export type Pairing = Partial<Pick<DeviceEntry, 'n' | 'ref' | 'addedAt'>>;

/**
 * Whether two entries of one phone tell of the same pairing: two of number, row id and time agree. One alone can mislead: a PC
 * on an older version keeps the earlier row id under the new number, and two PCs apart can give two pairings one number.
 */
export const samePairing = (a: Pairing, b: Pairing): boolean =>
  Number(a.n === b.n) + Number(Boolean(a.ref) && a.ref === b.ref) + Number(a.addedAt === b.addedAt) > 1;

/** Whether `a` is a later pairing than `b`: by its time, with one time the higher number. */
export const pairedLater = (a: Pairing, b: Pairing): boolean =>
  !samePairing(a, b) && ((a.addedAt ?? 0) - (b.addedAt ?? 0) || (a.n ?? 0) - (b.n ?? 0)) > 0;

/** What names the pairing of this entry to another PC. */
export const pairingOf = ({ n, ref, addedAt }: Pick<DeviceEntry, 'n' | 'ref' | 'addedAt'>): Pairing => ({ n, addedAt, ...(ref ? { ref } : {}) });

/** What is kept of the entry that took a device's place: its key, and the pairing that ended for it (none: an app from before said so, which knows a key's first pairing only). */
export interface Took { into?: string; about?: Pairing }

/** The first pairing of these entries of one key. */
const firstOf = (rows: readonly Pairing[]): Pairing | undefined => rows.reduce<Pairing | undefined>((a, b) => (a && !pairedLater(a, b) ? a : b), undefined);

/** The key of what took the place of `row`, one of the entries of its key (`rows`): a word about one pairing says nothing about a later one. */
export function tookPlace({ into, about }: Took, row: Pairing, rows: readonly Pairing[]): string | undefined {
  const ended = about ?? firstOf(rows) ?? row;
  return into !== undefined && !pairedLater(row, ended) ? into : undefined;
}

/** Whether `word` says more than what is kept about the same key: nothing is, or it is about a later pairing. */
export const tookLater = (word: Took, kept: Took, rows: readonly Pairing[]): boolean =>
  word.into !== undefined && (kept.into === undefined || (word.about !== undefined && pairedLater(word.about, kept.about ?? firstOf(rows) ?? word.about)));

/** The entry held here that `entry` tells of: of a phone the one of the same pairing, of any other device the one with its key. */
export function heldPairing(numbers: Pick<Numbers, 'device' | 'deviceByKey' | 'deviceByRef'>, entry: DeviceEntry): DeviceEntry | undefined {
  const keyed = entry.key ? numbers.deviceByKey(entry.key) : undefined;
  if (entry.kind !== 'phone' || keyed?.kind !== 'phone') return keyed;
  return [keyed, numbers.device(entry.n), entry.ref ? numbers.deviceByRef(entry.ref) : undefined].find((row) => row?.key === entry.key && samePairing(row, entry));
}
