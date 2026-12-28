// What a person is asked where two removals speak against each other (contests.ts), and what their answer does (28.12.2026). The
// question stands on the line of the device in Settings › Devices, with Keep and Remove:
// - a PC that is out here by a word another one speaks against: 'Removed by Beta. Delta removed Beta.' Keep brings it back and takes
//   out the one that said it, by this PC's own word; Remove leaves it out, and the word against the other one is false;
// - a PC that is out here by the word of one that was out itself by then, or that a person here took to be false. Keep brings it back;
// - a device that waits because such a word would have ended it. Keep lets it go, Remove takes it out;
// - this very PC, taken out by such a word (devices/removed-here.ts). Keep: it goes on here, and the one that said it is out.
// Only a person at this PC answers, whoever they are, and for this PC: a stolen key cannot, and no word of another device ends a
// question, however that one came in. It has no time limit. Each other PC hears what this one signs for, as after every Accept and
// Remove. A device that came back does so by its own Keep alone, never along with another one.
// Owns: who is asked about, and the two answers. Never: judges a word (heard.ts).

import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import type { Removal } from '../../shared/company/index.ts';
import { removedHere, type RemovedHere } from '../devices/removed-here.ts';
import { againstOf, answered, answersOf, dropAgainst, firstSigner, noteAnswer, type Against } from './contests.ts';
import { broughtBy, contestsHere, HeardList, SKEW_MS } from './heard.ts';
import { listedDevice, liveDevice } from './rules.ts';

/** So long before a device came into question its other removals are asked about too: the rest are from before, and stand. */
const NEAR_MS = 30 * 86_400_000;

/** A device a person is asked about: `by` took it out, `other` took that one out. `against`: the device a Keep takes out. `waits`: it is on hold, not out. */
export interface Ask { key: string; by: string; other?: string; against?: string; waits?: true }

export interface AskDeps {
  db: Db;
  numbers: Numbers;
  /** This device's own key (base64url). */
  selfKey: string;
  now: number;
  /** Whether the device with this key went into another row of the same PC (devices/marks.ts): nobody is asked about it. */
  merged?(key: string): boolean;
}

/** What the answers do beside what is written down here (index.ts). */
export interface AnswerDeps extends AskDeps {
  /** The kept removal of `key` goes, and the row is in use again; of this very PC: the mark that it was removed goes. */
  bringBack(key: string): void;
  /** Signed here, as of `at`: `key` is out. */
  takeOut(key: string, at: number): void;
  /** The earliest time a removal of `key` can have (state.ts from). */
  from(key: string): number;
  /** The device is in the list by a decision made here. */
  letIn(key: string): void;
}

const heardHere = (list: HeardList, { key, at }: Removal): number => list.note(key)?.told?.at ?? list.note(key)?.at ?? at;
const wordsOf = (list: HeardList, removal: Removal): readonly Removal[] => list.note(removal.key)?.words ?? [removal];
const signerOf = (numbers: Numbers, { removal, heard }: Against): string => firstSigner(numbers, removal, heard.words);
const toldAt = ({ heard }: Against): number => heard.told?.at ?? heard.at;

/** The noted words nobody here has answered. */
const openOf = ({ db, numbers }: AskDeps): Against[] => againstOf(db).filter(({ removal, heard }) => !answered(db, numbers, removal, heard.words));

/** Whether this PC may have a question about the device with this key: the quick look before all of them are worked out. */
export function mayAsk({ db, numbers, selfKey }: AskDeps, key: string): boolean {
  if (key === selfKey) return removedHere(db) !== undefined;
  return contestsHere(numbers).has(key) || (!listedDevice(numbers, key) && new HeardList(db, numbers).of(key) !== undefined);
}

/**
 * Whether a word speaks against the removal of this very PC: it names one whose word that was, or the device that one came in with.
 * For the second not by a signer that came in with the named device as well: that says nothing about the two.
 */
export function namesMark(db: Db, numbers: Numbers, mark: RemovedHere, { key, at, by }: Pick<Removal, 'key' | 'at' | 'by'>): boolean {
  const said = [mark.first ?? mark.by, mark.by];
  if (said.includes(key)) return true;
  const came = broughtBy(db, numbers, key, at);
  return !came.includes(by) && said.some((one) => came.includes(one));
}

/** What a noted word puts in question here, by key: the kept removals it speaks against; where this PC was taken out itself, that alone. Nothing, once a person here answered it. */
export function questionedBy({ db, numbers, selfKey }: Pick<AskDeps, 'db' | 'numbers' | 'selfKey'>): (one: Against) => string[] {
  const mark = removedHere(db);
  const list = new HeardList(db, numbers);
  return (one) => {
    if (answered(db, numbers, one.removal, one.heard.words)) return [];
    if (mark) return namesMark(db, numbers, mark, { ...one.removal, by: signerOf(numbers, one) }) ? [selfKey] : [];
    return list.contradicted(one.removal, one.heard).map((out) => out.key);
  };
}

/** The kept removals a noted word puts in question: those it speaks against, and what the device it names said of others around that time. */
function questioned(list: HeardList, one: Against): Removal[] {
  const { key } = one.removal;
  const direct = list.contradicted(one.removal, one.heard);
  const near = list.removals.filter((removal) => heardHere(list, removal) > toldAt(one) - NEAR_MS && wordsOf(list, removal).some((word) => word.by === key && word.key === removal.key));
  return direct.length ? [...new Set([...direct, ...near])] : [];
}

/** Everyone a person is asked about here, by key. */
export function asksOf(deps: AskDeps): Map<string, Ask> {
  const { db, numbers, selfKey } = deps;
  const asks = new Map<string, Ask>();
  const words = openOf(deps);
  const mark = removedHere(db);
  if (mark) { // nothing else is decided here meanwhile
    const by = mark.first ?? mark.by;
    const named = words.filter((one) => namesMark(db, numbers, mark, { ...one.removal, by: signerOf(numbers, one) }));
    // By this PC's own word Keep takes out one whose word that was, and nobody else. A word about the device that one came in with
    // stays noted: it counts by its own signer once this PC is back (state.ts settle), and takes along what came in with that device.
    const one = named.find(({ removal }) => removal.key === by) ?? named.find(({ removal }) => removal.key === mark.by);
    if (named.length) asks.set(selfKey, { key: selfKey, by, against: one?.removal.key ?? by, ...(one?.removal.key === by ? { other: signerOf(numbers, one) } : {}) });
    return asks;
  }
  const list = new HeardList(db, numbers);
  if (!list.removals.length) return asks;
  const answers = answersOf(db);
  const open = (removal: Removal): boolean => {
    const { key } = removal;
    const row = numbers.deviceByKey(key);
    if (key === selfKey || row?.kind !== 'pc' || row.removedAt === undefined || list.gone(key) !== removal) return false;
    if (list.mine(removal) || deps.merged?.(key) || (numbers.user(row.user)?.status ?? 'removed') === 'removed') return false;
    return !(answers[key]?.out && heardHere(list, removal) <= answers[key].when);
  };
  for (const one of words) {
    const against = one.removal.key;
    for (const removal of questioned(list, one)) {
      if (asks.has(removal.key) || !open(removal)) continue;
      const by = firstSigner(numbers, removal, wordsOf(list, removal));
      asks.set(removal.key, { key: removal.key, by, against, ...(by === against ? { other: signerOf(numbers, one) } : {}) });
    }
  }
  /** A person here said that what this device says does not hold, or that it is not theirs. */
  const wrong = (by: string, heard: number): boolean => !liveDevice(numbers, by)
    && Object.entries(answers).some(([key, answer]) => (answer.by.includes(by) || (answer.out && key === by)) && heard > answer.when - NEAR_MS);
  for (const removal of list.removals) {
    const { key } = removal;
    const by = firstSigner(numbers, removal, wordsOf(list, removal));
    if (asks.has(key) || by === key || !open(removal)) continue;
    const waited = words.some((one) => one.hold && one.removal.key === key); // another one's word ends no question
    if (!waited && !wrong(by, heardHere(list, removal)) && !(list.note(key)?.told && list.late(removal))) continue;
    const out = list.gone(by);
    asks.set(key, { key, by, ...(out && out.by !== by ? { other: firstSigner(numbers, out, wordsOf(list, out)) } : {}) });
  }
  for (const [key, { by, other, out, along }] of contestsHere(numbers)) if (along === undefined) asks.set(key, { key, by, waits: true, ...(out === by ? { other } : {}) });
  return asks;
}

/** Keep, for one of them. */
export function keepAsked(deps: AnswerDeps, { key, against, waits }: Ask): void {
  const { db, numbers, now } = deps;
  const list = new HeardList(db, numbers);
  const mark = key === deps.selfKey ? removedHere(db) : undefined;
  const out = list.of(key);
  if (!waits && !out && !mark) return;
  const since = against === undefined ? undefined : falseSince(deps, list, against, mark?.heard);
  // all that was said of it is answered at once: also what it had waited for before another one took it out
  const words = againstOf(db, key);
  const [by, at] = [words.map((one) => signerOf(numbers, one)), words.map(({ removal }) => removal.at)];
  if (mark) { by.push(mark.first ?? mark.by); at.push(mark.at); }
  else if (out) {
    const first = list.note(key)?.first?.removal;
    by.push(firstSigner(numbers, out, wordsOf(list, out)));
    at.push(...[out, ...wordsOf(list, out).filter((word) => word.key === key), ...(first ? [first] : [])].map((one) => one.at));
  }
  noteAnswer(db, key, { by, at, when: now });
  dropAgainst(db, (one) => one.removal.key === key);
  if (!waits) deps.bringBack(key);
  if (since !== undefined && listedDevice(numbers, against)) deps.takeOut(against!, since);
  if (!mark) deps.letIn(key);
}

/** From when on the device with key `against` counts as out: from the time in the word that says so, but before all in question that this PC heard from it. */
function falseSince(deps: AnswerDeps, list: HeardList, against: string, marked: number | undefined): number {
  const { db, numbers } = deps;
  const words = againstOf(db, against);
  const said = [...words.flatMap((one) => questioned(list, one)).map((removal) => heardHere(list, removal)), ...(marked === undefined ? [] : [marked])];
  const at = Math.min(deps.now, ...words.map(({ removal }) => removal.at), ...said.map((heard) => heard - SKEW_MS));
  return Math.max(at, (listedDevice(numbers, against)?.addedAt ?? 0) + 1, deps.from(against));
}

/** Remove, for one of them: before this PC signs that the device is out. */
export function removeAsked({ db, numbers, now }: AskDeps, { key, against }: Ask): void {
  if (against !== undefined) {
    const list = new HeardList(db, numbers);
    const wrong = againstOf(db, against).filter((one) => questioned(list, one).some((out) => out.key === key));
    noteAnswer(db, against, { by: wrong.map((one) => signerOf(numbers, one)), at: [], when: now });
    dropAgainst(db, (one) => wrong.some(({ removal }) => removal.sig === one.removal.sig));
  }
  noteAnswer(db, key, { by: [], at: [], when: now, out: true });
  dropAgainst(db, (one) => one.removal.key === key);
}
