// Find the people and rooms whose names were spoken, even when written differently.
// Owns: matching names by sound. Never: deciding who to ring or write to.

import type { CallTarget } from './auto-target.ts';
import { FILLER, plain, soundOf } from './spoken-words.ts';

/** A target's name, in words and by its sound. */
const NAMES = new WeakMap<CallTarget, { name: string[]; whole: string; words: string[] }>();
const nameOf = (target: CallTarget) => {
  const known = NAMES.get(target);
  if (known) return known;
  const name = plain(target.name), made = { name, whole: soundOf(name.join('')), words: name.map(soundOf) };
  NAMES.set(target, made);
  return made;
};

/** The names that were said, by their sound: each target with where its name stands (`count` words from `from` on) and how much of the name that is: its words, 0 for only the end of it. */
export function heardNames(said: readonly string[], targets: readonly CallTarget[]): { target: CallTarget; from: number; count: number; full: number }[] {
  const hits: { target: CallTarget; from: number; count: number; full: number }[] = [];
  /** The sounds of count words from each place on, worked out once for all names: with 200 chats a message of 300 words took 1.8 s. */
  const heard: (readonly string[])[] = [];
  const sounds = (count: number): readonly string[] => (heard[count] ??= said.slice(0, Math.max(0, said.length - count + 1)).map((_, at) => soundOf(said.slice(at, at + count).join(''))));
  for (const target of targets) {
    const { name, whole, words } = nameOf(target);
    if (whole.length < 2) continue;
    // the whole name, also written together or apart ("Annammeier")
    for (let count = 1; count <= name.length + 1 && hits.at(-1)?.target !== target; count++) {
      const from = sounds(count).indexOf(whole);
      if (from >= 0) hits.push({ target, from, count, full: name.length });
    }
    if (hits.at(-1)?.target === target || name.length === 1) continue;
    // … also called by its first word: "Thomas" for "Thomas Berger". Only "Berger" is asked back, and counts when nothing else fits
    for (const [n, word] of (name.length === 2 && !target.room ? name : name.slice(0, 1)).entries()) {
      const from = word.length < 3 || FILLER.has(word) ? -1 : sounds(1).indexOf(words[n]);
      if (from >= 0) { hits.push({ target, from, count: 1, full: n ? 0 : 1 }); break; }
    }
  }
  // "Thomas Berger" said in full is not also a hit for the "Thomas" beside him
  const most = Math.max(0, ...hits.map((hit) => hit.full));
  return hits.filter((hit) => hit.full === most);
}
