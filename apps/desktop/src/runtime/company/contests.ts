// Two removals that speak against each other, and what a person said about them (28.12.2026). One device has another one out, and
// that one – or one that goes with it – says the same of the first. No date and no order of hearing tells which of the two is
// still the person's. So such a word ends nothing here by itself (state.ts takeRemoval): it is written down, the device it names
// goes on hold where the word would have counted, and a person says which one is still theirs (asks.ts).
// - One entry per device named and per device that said it first, so a word that comes again on another way, signed by whoever
//   passes it on, is the same one.
// - A signer has few places, all together have few. None makes room for another one as long as it is in question, and no time ends
//   that. Beyond them a word is noted only where it adds a question: about a removal, or a device, no noted one is about yet.
// - Who said a word first is a device this PC knows.
// - An answer stands against the word it was about, whoever signs that one again, and against later words of the device that said it.
// Owns: kv 'company'/'against' and 'company'/'answers'. Never: applies or signs anything, or says whether two words do speak
// against each other (heard.ts contradicted).

import type { Db } from '../db/database.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Removal } from '../../shared/company/index.ts';
import { removedHere } from '../devices/removed-here.ts';
import type { Heard } from './heard.ts';
import { liveDevice } from './rules.ts';

const NS = 'company';
/** So many words against kept ones are noted, and so many of them said first by one device. */
export const MAX_AGAINST = 32;
export const MAX_PER_SIGNER = 4;
const MAX_ANSWERS = 64;

/** A word that speaks against a kept one. `hold`: it would have counted, so the device it names waits. */
export interface Against { removal: Removal; heard: Omit<Heard, 'of'>; hold?: true }

/**
 * What a person said on this PC about a device. Kept: it is still theirs, so the words of the devices in `by` about it, and those
 * dated `at`, are false. `out`: it is not theirs.
 */
export interface Answer { by: string[]; at: number[]; when: number; out?: true }

/** The word that said first that the device is out: the last of those by a device that is or was in the list here. */
export const firstWord = (numbers: Numbers, removal: Removal, words?: readonly Removal[]): Removal =>
  words?.findLast((word) => word.key === removal.key && numbers.deviceByKey(word.by) !== undefined) ?? removal;
/** Whose word that is. */
export const firstSigner = (numbers: Numbers, removal: Removal, words?: readonly Removal[]): string => firstWord(numbers, removal, words).by;

const allAgainst = (db: Db): Record<string, Against> => new KvRepo(db).get<Record<string, Against>>(NS, 'against') ?? {};
const save = (db: Db, name: 'against' | 'answers', value: unknown): void => new KvRepo(db).set(NS, name, value, Date.now());

/** The words noted here against kept ones, whether they still are that or not; those about one device with `key`. */
export const againstOf = (db: Db, key?: string): Against[] => Object.values(allAgainst(db)).filter((one) => key === undefined || one.removal.key === key);

/** Notes such a word. `about`: the keys of what a word puts in question now (asks.ts). True: it is new here, or the device it names has to wait for it from now on. */
export function noteAgainst(db: Db, numbers: Numbers, removal: Removal, heard: Omit<Heard, 'of'>, hold: boolean, about: (one: Against) => readonly string[]): boolean {
  const all = allAgainst(db);
  const word: Against = { removal, heard, ...(hold ? { hold: true } : {}) };
  const signerOf = (one: Against): string => firstSigner(numbers, one.removal, one.heard.words);
  const signer = signerOf(word);
  const name = `${removal.key} ${signer}`;
  const had = all[name];
  if (had && (had.hold || !hold)) return false;
  // one whose device is in the list again, with nothing against it, has its say itself
  const kept = Object.entries(all).filter(([one, noted]) => one !== name && (noted.hold || !liveDevice(numbers, signerOf(noted)) || removedHere(db)));
  const full = kept.length >= MAX_AGAINST || kept.filter(([, one]) => signerOf(one) === signer).length >= MAX_PER_SIGNER;
  if (!had && full && !adds(word, kept.map(([, one]) => one), about)) return false;
  save(db, 'against', Object.fromEntries([...kept, [name, word]]));
  return true;
}

/** Whether a word is the first about something it puts in question, or about the device it names; one that has it wait: the first of those that do. */
function adds(word: Against, kept: readonly Against[], about: (one: Against) => readonly string[]): boolean {
  const open = new Set(about(word));
  if (!open.size) return false;
  let named = false;
  for (const one of kept) {
    if (word.hold && !one.hold) continue;
    const keys = about(one);
    for (const key of keys) open.delete(key);
    named ||= keys.length > 0 && one.removal.key === word.removal.key;
    if (named && !open.size) return false;
  }
  return true;
}

/** Forgets the noted words `which` names. True: there were some. */
export function dropAgainst(db: Db, which: (one: Against) => boolean): boolean {
  const all = Object.entries(allAgainst(db));
  const kept = all.filter(([, one]) => !which(one));
  if (kept.length !== all.length) save(db, 'against', Object.fromEntries(kept));
  return kept.length !== all.length;
}

/** The device with key `by` lists the one with key `key` again and tells no removal of it: what it told of that no longer holds that one. */
export function takenBack(db: Db, by: string, keeps: (key: string) => boolean): void {
  const all = Object.entries(allAgainst(db));
  const lets = ({ hold, heard, removal }: Against): boolean => hold === true && heard.told?.by === by && keeps(removal.key);
  if (!all.some(([, one]) => lets(one))) return;
  save(db, 'against', Object.fromEntries(all.map(([name, one]) => {
    if (!lets(one)) return [name, one];
    const { hold: _, ...rest } = one;
    return [name, rest];
  })));
}

export const answersOf = (db: Db): Record<string, Answer> => new KvRepo(db).get<Record<string, Answer>>(NS, 'answers') ?? {};

/** A person said it about the device with this key: added to what was said of it before, unless that was the opposite. */
export function noteAnswer(db: Db, key: string, answer: Answer): void {
  const { [key]: had, ...others } = answersOf(db);
  const same = had && had.out === answer.out ? had : undefined;
  const next: Answer = { ...answer, by: [...new Set([...answer.by, ...(same?.by ?? [])])], at: [...new Set([...answer.at, ...(same?.at ?? [])])].slice(0, MAX_ANSWERS) };
  save(db, 'answers', Object.fromEntries([[key, next] as const, ...Object.entries(others).sort(([, a], [, b]) => b.when - a.when).slice(0, MAX_ANSWERS - 1)]));
}

/** Whether a person here kept the device with this key at `at` or later: an unsigned line that ends it by then, from an older app, is not taken. */
export function keptSince(db: Db, key: string | undefined, at: number): boolean {
  const answer = key === undefined ? undefined : answersOf(db)[key];
  return answer !== undefined && !answer.out && at <= answer.when;
}

/**
 * Whether a person here has said already that this removal is false: that very one, whoever signs it again, or a later one of the
 * same device, as long as that is out here. What another device of the list says of it counts like every other removal.
 */
export function answered(db: Db, numbers: Numbers, removal: Removal, words: readonly Removal[] = [removal]): boolean {
  const answer = answersOf(db)[removal.key];
  if (!answer || answer.out) return false;
  return answer.at.includes(removal.at) || words.some(({ key, by, at }) => key === removal.key && at >= removal.at && answer.by.includes(by) && !liveDevice(numbers, by));
}
