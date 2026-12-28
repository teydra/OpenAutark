// Who brought each device into the list here, and when, by this PC's clock (24.12.2026; out of heard.ts 28.12.2026). heard.ts works
// out from it which devices go with one that is out, and origin.ts which of them wait.
// Owns: kv 'company'/'brought' (per device), which an app from before does not read. Never: judges a word or holds a device.

import type { Db } from '../db/database.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import { pairedLater } from '../numbers/pairing.ts';
import { KvRepo } from '../store/kv.ts';
import { listedAs, MAX_ORIGINS } from './origin.ts';

const NS = 'company';
/** So many devices keep a note of who brought or ended them, the latest. */
export const MAX_BROUGHT = 512;

/**
 * Who brought a device into the list here (the keys of all who signed for it) or ended it by a line of the sync, and when.
 * `sure`: by a row they signed, or let in on this PC; not by the sync or the lists alone, where who sends it may have it from
 * the very PC that asks. `told`: for one of those, what the one in `by` said since of where it has it from, back to a signed row
 * (0: no note). `join`: it was in the list this PC got when it came into the company.
 */
export interface Brought { by: string[]; at: number; sure?: boolean; told?: Brought | 0; join?: boolean }

export const latest = (notes: Record<string, Brought>, key: string, note: Brought): Record<string, Brought> =>
  Object.fromEntries([[key, note] as const, ...Object.entries(notes).filter(([one]) => one !== key).sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_BROUGHT - 1)]);

export const broughtOf = (db: Db): Record<string, Brought> => new KvRepo(db).get<Record<string, Brought>>(NS, 'brought') ?? {};

/** Whether the entry `now` tells of a device that came just now: `was`, its entry until then, is none, or – of a phone – an earlier pairing. */
export const cameNow = (now: DeviceEntry | undefined, was: DeviceEntry | undefined): boolean => now !== undefined && (!was || (now.kind === 'phone' && pairedLater(now, was)));

/** Whether a device came from the lists or the sync of the device `from`, and by nothing else. */
export const hadFrom = (note: Brought, from: string | undefined): boolean => !note.sure && note.by.length === 1 && note.by[0] === from;

/** What `from` says (`listed`) of the devices this PC has from it alone: where it has them from itself. Two that took each other out are told apart by it (cameWith). */
export function noteTold(db: Db, from: string, listed: unknown, former?: unknown): void {
  const brought = broughtOf(db);
  const next = Object.fromEntries(Object.entries(brought).map(([key, note]) => {
    const told = hadFrom(note, from) ? listedAs(listed, key) ?? listedAs(former, key) : undefined;
    return [key, told === undefined ? note : { ...note, told }];
  }));
  if (JSON.stringify(next) !== JSON.stringify(brought)) new KvRepo(db).set(NS, 'brought', next, Date.now());
}

/** This PC takes a device out itself at `at`: what is noted here came in before that, also where its clock is behind the one that dated the row. */
export function noteBefore(db: Db, at: number): void {
  const notes = Object.entries(broughtOf(db));
  if (notes.some(([, note]) => note.at > at)) new KvRepo(db).set(NS, 'brought', Object.fromEntries(notes.map(([key, note]) => [key, { ...note, at: Math.min(note.at, at) }])), Date.now());
}

/** The possible sources of a word in the bounded notes that came with it. */
export function sources(notes: Record<string, Brought>): Set<string> {
  const keys = new Set<string>();
  for (const one of Object.values(notes)) {
    for (let note: Brought | 0 | undefined = one; note; note = note.told) for (const by of note.by) keys.add(by);
  }
  return keys;
}

/** For judging whose word it is: follow the list copies to the first admission, never past the device in question. */
export function origin(note: Brought, stop: string, excluded: ReadonlySet<string>): Brought {
  const seen = new Set<string>();
  let at = note.at;
  while (!note.sure && note.by.length === 1 && note.told && !note.by.includes(stop)) {
    const [via] = note.by;
    if (excluded.has(via) || seen.has(via) || seen.size >= MAX_ORIGINS) break;
    seen.add(via);
    note = note.told;
    at = Math.min(at, note.at);
  }
  return { by: note.by, at };
}

/**
 * The devices that go with the one with key `key`, out since `since`: all who brought them were it or go with it too, and
 * they came after that. Not a `spared` one and what only that one brought. Those that are out already are among them: what
 * they brought goes too, whichever removal comes first.
 */
export function broughtBy(db: Db, numbers: Numbers, key: string, since: number, spared: (key: string) => boolean = () => false, brought = broughtOf(db)): string[] {
  const notes = Object.entries(brought).filter(([one, note]) => note.at > since && !spared(one));
  const out = new Set([key]);
  for (let before = 0; before !== out.size;) {
    before = out.size;
    for (const [one, note] of notes) if (note.by.every((by) => out.has(by)) && !out.has(one)) out.add(one);
  }
  out.delete(key);
  return [...out];
}
