// What this device tells the linked ones of the removals it keeps, of who brought each device, and of the words against each other
// (28.12.2026, out of state.ts, whose top says what each part of the message is for).
// Owns: the message and what a hello shows. Never: takes anything in or writes anything down.

import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import type { Removal, SignedRow } from '../../shared/company/index.ts';
import { MAX_HELLO_REMOVED } from '../../shared/link/handshake.ts';
import { removedHere } from '../devices/removed-here.ts';
import { handAt } from '../remote/by-hand.ts';
import { againstOf, answered, firstWord } from './contests.ts';
import { broughtOf, HeardList, inQuestion, tiesHere, type Brought, type Dated, type Heard } from './heard.ts';
import type { CompanyKeys } from './keys.ts';
import { notedOf } from './origin.ts';
import { heldDevice } from './rules.ts';

/** So many words against kept ones are told on, and heard of one device at a time. */
export const MAX_CONTRARY = 8;

/** What goes beside the removal of `key` at `at`: when the teller heard it, and whose word it was (heard.ts Heard.words). */
export interface RemovalWord { key: string; at: number; heard?: number; through?: Removal[] }

/** `earlier`: removals the same devices were out by before (heard.ts Heard.first), signed and taken like every other one. */
export interface StateMessage { key?: unknown; rows?: unknown[]; earlier?: unknown[]; removed?: unknown[]; vouched?: unknown[]; words?: unknown[]; listed?: unknown; former?: unknown; noted?: unknown; now?: unknown; started?: unknown; against?: unknown[] }

/** A kept removal the way others hear it from here (index.ts passedOn). */
export interface PassedOn { removed: Removal; vouched?: Removal }

export interface TellingDeps {
  db: Db;
  keys: Pick<CompanyKeys, 'grant'>;
  numbers(): Numbers | undefined;
  /** This device's own key (base64url). */
  selfKey: string;
  clocks(): { now: number; started?: number };
}

export class Telling {
  private readonly deps: TellingDeps;
  constructor(deps: TellingDeps) { this.deps = deps; }

  /**
   * Those of them it tells on, on every way: not what a device said that was out itself by then (heard.ts late), nor an old one of a
   * device that is held here, nor one in question here, as long as the word against it has a device wait (heard.ts contestsOf).
   */
  said(): Removal[] {
    const numbers = this.deps.numbers();
    const list = new HeardList(this.deps.db, numbers);
    const asked = inQuestion(numbers);
    return list.removals.filter((removal) => !list.late(removal) && !asked.has(removal.key) && !(numbers && heldDevice(numbers, removal.key)));
  }

  /** The message for a linked device: the key, a row about it signed here (`row`), and the removals told on as `passedOn` says them. */
  message(row: SignedRow | undefined, passedOn: (removal: Removal) => PassedOn): StateMessage {
    const key = this.deps.keys.grant();
    const noted = notedOf(this.deps.db);
    const list = new HeardList(this.deps.db, this.deps.numbers());
    const kept = this.said();
    // The same word can be both kept itself and the reason another device went. Tell it first, keeping the hearing
    // of that signed word just as we do when it only travels under 'earlier'. Never lend that time to another signature.
    // The same for one that others are held for here: they get no word of their own that would name it.
    const holding = new Set([...tiesHere(this.deps.numbers()).values()].map((tie) => tie.of));
    const dated = kept.flatMap((one): Dated[] => {
      const note = list.note(one.key);
      return [...(note?.first ? [note.first] : []), ...(note && holding.has(one.key) ? [{ removal: one, at: note.at, ...(note.words ? { words: note.words } : {}) }] : [])];
    }).filter(({ removal, ...heard }) => !list.late(removal, heard));
    const roots = new Map(dated.map((one) => [one.removal.sig, one]));
    kept.sort((a, b) => Number(roots.has(b.sig)) - Number(roots.has(a.sig)));
    const said = kept.map(passedOn);
    const vouched = said.flatMap((one) => one.vouched ?? []);
    const told = new Set(kept.map((removal) => `${removal.key} ${removal.at}`));
    const first = dated.filter(({ removal }) => {
      const name = `${removal.key} ${removal.at}`;
      return !told.has(name) && told.add(name);
    });
    const earlier = first.map((one) => passedOn(one.removal)).flatMap((one) => [one.removed, ...(one.vouched ? [one.vouched] : [])]);
    const words = [...first.map((one) => this.wordOf(one.removal, one)), ...kept.map((removal) => {
      const word = this.wordFor(removal, list);
      const root = roots.get(removal.sig);
      return root && root.at < word.heard! ? { ...word, heard: root.at } : word;
    })];
    const against = this.against();
    return {
      ...(key ? { key } : {}), ...(row ? { rows: [row] } : {}), ...(earlier.length ? { earlier } : {}), removed: said.map((one) => one.removed), ...(vouched.length ? { vouched } : {}),
      ...(kept.length ? { words } : {}), ...(noted === undefined ? {} : { noted }), ...this.listed(), ...this.deps.clocks(), ...(against.length ? { against } : {}),
    };
  }

  /** The words noted here against kept ones, each as it was signed first; not those a person here said to be false. */
  private against(): Removal[] {
    const numbers = this.deps.numbers();
    if (!numbers) return [];
    return againstOf(this.deps.db).filter(({ removal, heard }) => !answered(this.deps.db, numbers, removal, heard.words))
      .sort((a, b) => (b.heard.told?.at ?? 0) - (a.heard.told?.at ?? 0)).slice(0, MAX_CONTRARY).map(({ removal, heard }) => firstWord(numbers, removal, heard.words));
  }

  /** What goes beside a kept removal: whose word it was, and when this device heard it – what others said about that stays here. */
  wordFor(removal: Removal, list = new HeardList(this.deps.db, this.deps.numbers())): RemovalWord {
    return this.wordOf(removal, list.note(removal.key));
  }

  /** When this device heard of a kept removal, by its own clock; one kept by an app from before: when it was signed. */
  heardAt(removal: Removal): number {
    const note = new HeardList(this.deps.db, this.deps.numbers()).note(removal.key);
    return note?.told?.at ?? note?.at ?? removal.at;
  }

  /**
   * The removals of PCs a hello of this device shows, each as it was signed first: its own before the others, then the latest. A PC
   * that does not let it in may have heard the opposite from one that is out, and no other way of telling is left (hearContrary).
   */
  hello(): Removal[] {
    const { db, selfKey } = this.deps;
    const numbers = this.deps.numbers();
    if (!numbers || removedHere(db)) return [];
    const pcs = new Set(numbers.devices({ withRemoved: true }).filter((device) => device.kind === 'pc').map((device) => device.key));
    const list = new HeardList(db, numbers);
    return this.said().filter((removal) => pcs.has(removal.key)).map((removal) => firstWord(numbers, removal, list.note(removal.key)?.words))
      .sort((a, b) => Number(b.by === selfKey) - Number(a.by === selfKey) || b.at - a.at).slice(0, MAX_HELLO_REMOVED);
  }

  private wordOf(removal: Removal, note: Partial<Heard> | undefined): RemovalWord {
    const through = note?.words ?? [removal];
    const heard = note?.told?.at ?? note?.at ?? removal.at; // no note: kept by an app from before
    return { key: removal.key, at: removal.at, heard, ...(through.some((one) => one.by !== this.deps.selfKey) ? { through } : {}) };
  }

  /**
   * Who brought each device here, and when: those of the list, the held ones too, and those that were in it, since what came by
   * them may still wait elsewhere. Without a note the Accept by hand on this PC says it; 0: it was here before this PC wrote that down.
   */
  listed(): { listed: Record<string, Brought | 0>; former?: Record<string, Brought> } {
    const { db, selfKey } = this.deps;
    const brought = new Map(Object.entries(broughtOf(db)));
    const says = ({ at, by, sure, told }: Brought): Brought => ({ at, by, sure, told });
    const listed = Object.fromEntries((this.deps.numbers()?.devices({ withRemoved: true }) ?? []).flatMap((row) => {
      if (!row.key || row.removedAt !== undefined) return [];
      const [note, hand] = [brought.get(row.key), handAt(db, row)];
      return [[row.key, note ? says(note) : hand === undefined ? 0 : says({ at: hand, by: [selfKey], sure: true })] as const];
    }));
    const former = [...brought].filter(([key]) => !Object.hasOwn(listed, key)).map(([key, note]) => [key, says(note)] as const);
    return { listed, ...(former.length ? { former: Object.fromEntries(former) } : {}) };
  }
}
