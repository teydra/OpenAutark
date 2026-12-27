// Find the people and rooms whose names were spoken, even when written differently.
// Owns: matching names by sound. Never: deciding who to ring or write to.

import type { CallTarget } from './auto-target.ts';
import { COMMAND_WORDS, FILLER, plain, soundOf } from './spoken-words.ts';

/** Numbers as recognizers write them out, German and English ("zwo" is what one says on the phone). Not "ein": it is mostly "a". */
const DIGITS = new Map<string, string>(Object.entries({
  eins: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, funf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwolf: 12,
  dreizehn: 13, vierzehn: 14, funfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  zwanzig: 20, dreissig: 30, vierzig: 40, funfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}).map(([word, value]) => [word, String(value)]));
const UNITS: Record<string, number> = { ein: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, funf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9 };
const COMPOUND = /^(ein|zwei|zwo|drei|vier|funf|sechs|sieben|acht|neun)und(zwanzig|dreissig|vierzig|funfzig|sechzig|siebzig|achtzig|neunzig)$/;

/** The words with every number in digits, each word in its place: of "twenty two" the second is left empty. */
export function asDigits(words: readonly string[]): string[] {
  const out = words.map((word) => {
    const both = COMPOUND.exec(word);
    return both ? String(Number(DIGITS.get(both[2])) + UNITS[both[1]]) : DIGITS.get(word) ?? word;
  });
  for (let at = 0; at + 1 < out.length; at++) {
    if (/^[2-9]0$/.test(out[at]) && /^[1-9]$/.test(out[at + 1]) && DIGITS.has(words[at])) { out[at] = String(Number(out[at]) + Number(out[at + 1])); out[at + 1] = ''; }
  }
  return out;
}

/** The number in a name, if it has one: what tells "Ana 2" from "Ana 6". */
export const numberOf = (target: Pick<CallTarget, 'name'>): string | undefined => asDigits(plain(target.name)).findLast((word) => /^\d+$/.test(word));

/** A target's name, in words and by its sound. */
const NAMES = new WeakMap<CallTarget, { name: string[]; whole: string; words: string[] }>();
const nameOf = (target: CallTarget) => {
  const known = NAMES.get(target);
  if (known) return known;
  const name = asDigits(plain(target.name)).filter(Boolean), made = { name, whole: soundOf(name.join('')), words: name.map(soundOf) };
  NAMES.set(target, made);
  return made;
};

/** The names that were said, by their sound: each target with where its name stands (`count` words from `from` on) and how much of the name that is: its words, 0 for only the end of it. */
export function heardNames(said: readonly string[], targets: readonly CallTarget[]): { target: CallTarget; from: number; count: number; full: number }[] {
  const hits: { target: CallTarget; from: number; count: number; full: number }[] = [];
  /** The sounds of count words from each place on, worked out once for all names: with 200 chats a message of 300 words took 1.8 s. */
  const heard: (readonly string[])[] = [];
  const digits = asDigits(said);
  const sounds = (count: number): readonly string[] => (heard[count] ??= digits.slice(0, Math.max(0, digits.length - count + 1)).map((_, at) => soundOf(digits.slice(at, at + count).join(''))));
  /** A number said as two words ("twenty two") takes both of them. */
  const spanned = (from: number, count: number): number => { while (digits[from + count] === '') count++; return count; };
  for (const target of targets) {
    const { name, whole, words } = nameOf(target);
    if (whole.length < 2) continue;
    // the whole name, also written together or apart ("Annammeier")
    for (let count = 1; count <= name.length + 1 && hits.at(-1)?.target !== target; count++) {
      const from = sounds(count).indexOf(whole);
      if (from >= 0) hits.push({ target, from, count: spanned(from, count), full: name.length });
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

/** A place in a question back: the first, second or third name it said. */
const NTH = [/^(first|erste[nrs]?|eins|1)$/, /^(second|zweite[nrs]?|zwei|zwo|two|2)$/, /^(third|dritte[nrs]?|drei|three|3)$/];
const ORDINALS = [/^(first|erste[nrs]?)$/, /^(second|zweite[nrs]?)$/, /^(third|dritte[nrs]?)$/];
/** "Sarah 6, I mean Sarah 2", "nein, Sarah 2": what is said after it counts. */
const CORRECTS = /^(nein|no|mean|meant|meine|meinte)$/;

/** An answer to a question back by a place in it ("the second one") or by the number in a name ("Ana 2"). `only` says whether nothing else was said. `pick`: the one meant. `again`: several have that number, or nobody has (then it is empty), so it is asked again. Undefined: the words say neither, or more than that. */
export function byPlaceOrNumber(said: readonly string[], among: readonly CallTarget[], all: readonly CallTarget[], named: readonly string[], only: (these: readonly string[], no: boolean) => boolean): { pick: CallTarget } | { again: CallTarget[]; more?: boolean } | undefined {
  // With numbers in the names ("Ana 6 or Ana 2?"), "two" is somebody's name and no place in the question: only "the second one" is that
  const numbered = among.some(numberOf);
  const places = numbered ? ORDINALS : NTH;
  const nth = places.findIndex((which) => said.some((word) => which.test(word)));
  const digits = numbered ? asDigits(said) : [];
  const counts = (at: number) => /^\d+$/.test(digits[at] ?? '') && !(said[at] === 'one' && (nth >= 0 || /^(the|that|this|which)$/.test(said[at - 1] ?? '')));
  // "two, not six" says which one is not meant: nothing corrects there
  const fix = said.some((word) => word === 'not' || word === 'nicht') ? -1 : said.findLastIndex((word) => CORRECTS.test(word));
  const numbers = [...new Set(digits.filter((_, at) => at > fix && counts(at)))];
  if (!numbers.length) return nth >= 0 && among[nth] && only([...named, ...said.filter((word) => places[nth].test(word))], true) ? { pick: among[nth] } : undefined;
  // two numbers and nothing that says which: asked again, never the first one. A longer sentence is the model's to read
  if (numbers.length > 1) return said.length <= COMMAND_WORDS ? { again: [], more: !only([...named, ...said.filter((_, at) => counts(at) || digits[at] === '')], true) } : undefined; // more: words beside the numbers, which waiting words keep
  const [spoken] = numbers;
  const familyOf = (target: CallTarget) => soundOf(plain(target.name)[0] ?? '');
  const family = new Set(among.map(familyOf));
  const sounded = new Set(said.map((word) => soundOf(word)));
  const has = (targets: readonly CallTarget[]) => targets.filter((target) => numberOf(target) === spoken);
  // one of those asked about, or another of the same name where that name is said: "no, Ana 2"
  const meant = has(among).length ? has(among) : has(all).filter((target) => family.has(familyOf(target)) && sounded.has(familyOf(target)));
  const corrected = fix < 0 ? [] : [said[fix], ...said.slice(0, fix).filter((_, at) => counts(at))];
  const these = [...named, ...corrected, ...said.filter((_, at) => digits[at] === spoken || digits[at] === ''), ...heardNames(said, meant).flatMap((hit) => said.slice(hit.from, hit.from + hit.count))];
  if (!only(these, !meant.some((target) => among.includes(target))) || (nth >= 0 && among[nth] !== meant[0])) return undefined;
  return meant.length === 1 ? { pick: meant[0] } : { again: meant };
}
