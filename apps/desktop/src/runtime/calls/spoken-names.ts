// Find the people and rooms whose names were spoken, even when written differently.
// Owns: matching names by sound. Never: deciding who to ring or write to.

import type { CallTarget } from './auto-target.ts';
import { COMMAND_WORDS, FILLER, NAME_WORDS, nearSound, plain, soundOf } from './spoken-words.ts';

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
const ORDINALS = [/^(first|erste[nrs]?|eerste|primer[oa]|primeir[oa]|premiere?|prim[ao]|pierwsz\w+)$/, /^(second[aoe]?|zweite[nrs]?|tweede|segund[oa]|deuxieme|drug(a|i|iej|iego))$/, /^(third|dritte[nrs]?|derde|tercer[oa]|terceir[oa]|terz[oa]|troisieme|trzeci\w*)$/];
/** Whether that place is said there. "Wait a second.", "un segundo" is a time, and "Prima." is a German yes: "la prima". */
const placeAt = (said: readonly string[], n: number, which: RegExp | undefined): boolean => !!which?.test(said[n]) && !(/^(second[eo]?|segundo)$/.test(said[n]) && /^(an?|one|another|un[ae]?|um|eine?)$/.test(said[n - 1] ?? '')) && (said[n] !== 'prima' || /^(al)?la$/.test(said[n - 1] ?? ''));
/** "Sarah 6, I mean Sarah 2", "nein, Sarah 2": what is said after it counts. */
const CORRECTS = /^(nein|no|mean|meant|meine|meinte)$/;

/** An answer to a question back by a place in it ("the second one") or by the number in a name ("Ana 2"). `only` says whether nothing else was said. `pick`: the one meant. `again`: several have that number, or nobody has (then it is empty), so it is asked again. Undefined: the words say neither, or more than that. */
export function byPlaceOrNumber(said: readonly string[], among: readonly CallTarget[], all: readonly CallTarget[], named: readonly string[], only: (these: readonly string[], no: boolean) => boolean): { pick: CallTarget } | { again: CallTarget[]; more?: boolean } | undefined {
  // With numbers in the names ("Ana 6 or Ana 2?"), "two" is somebody's name and no place in the question: only "the second one" is that
  const numbered = among.some(numberOf);
  const places = numbered ? ORDINALS : NTH;
  const nth = places.findIndex((which) => said.some((_, n) => placeAt(said, n, which)));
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

/** The names an answer says: a small word is none in it. "Ruf an." rang Ann, "Dann ja." Dan. */
export const namesIn = (said: readonly string[], targets: readonly CallTarget[]): ReturnType<typeof heardNames> => heardNames(said, targets).filter((hit) => hit.count > 1 || !FILLER.has(said[hit.from]) || plain(hit.target.name).includes(said[hit.from]));

/** Ahead of a "klar" these make it a yes: "Na klar.", "Alles klar.", "Geht klar." Not "is": "It is clear." may be "It is Clara." */
const SURELY = /^(na|alles|all|aber|ganz|geht)$/;
/** Everyday words of an answer that sound near a name (Mark, Kurt, Klaus, Nico, Sandy, Mira): nobody's name, but for right behind a "to". Not "klar": Clara is heard so. */
const AGREED = /^(mach\w?|make|go|gute?|good|great|fine|gerne?|sicher|sure|right|course|freilich|logisch|logo|klasse|cool|nice|ruhig|damit|meine?|mir|nur|idee|one|send|kurz|nein|accord|bene|bien|certo|graag|maar|jasne)$/;
/** … a "to", also as it is misheard: "Two clear.", "Ein klar." */
const TOWARDS = /^(to|two|for|an|fur|zu|de|a|ein)$/;

/** Who an answer may name with a badly heard name: "To Clara." was heard as "Ein klar." and "De cara.", and the model took it for a yes to somebody else, 0.93 sure (28.12.2026). "Klar, mach das." names nobody.
 * Behind a yes (`yes`), and in a longer answer, only a word right behind a "to" does: "Okay, de cara.", "Das soll bitte an klar gehen." */
export function nearNames(said: readonly string[], targets: readonly CallTarget[], yes = false): CallTarget[] {
  const alone = said.filter((word) => !FILLER.has(word)).length === 1, strict = yes || said.length > NAME_WORDS;
  const words = said.filter((word, n) => {
    const before = said[n - 1] ?? '', to = TOWARDS.test(before);
    return !FILLER.has(word) && (strict ? to && !AGREED.test(word) : to || (!SURELY.test(before) && !AGREED.test(word) && (n > 0 || alone)));
  });
  return targets.filter((one) => !one.room && words.some((word) => nearSound(word, plain(one.name)[0] ?? '')));
}

/** What stands before a name or a place that is not meant: "not the first one", "nicht die erste", "no a la primera", "Non Thomas." */
const TURNED_DOWN = /(^| )((not|nich?t?|never|nie|pas|niet|nunca|jamais|nao|non)( (the|die|der|das|den|la|le|el|il|de|a|o))*|no( (la|le|el|il|a|al|o))+)$/;

/** Beside one of these a word stands alone: "Two clear.", "Un segundo.", "Ja, Prima." */
const BESIDE = /^(to|two|for|an|fur|zu|de|l[ae]|el|il|a|ein|un[ae]?|one|ja|yes|si|oui)$/;

/** With several on offer an answer of one word must show which, however sure the model is: "To Clara." was heard as "Ein klar." and went to one of the two, 0.99 sure (28.12.2026). It shows her by her name, by her place in the question, or by what may be left of her name. While more may come, only the bare name or place counts: "It wasn't the first one" has a "not" in every language. A longer answer says whom it means and the model reads that, once it is `settled`: said to the end and read very surely. `yes`: it begins with one, and names nobody by that. */
export function shows(said: readonly string[], target: CallTarget, among: readonly CallTarget[], { settled, yes }: { settled: boolean; yes: boolean }): boolean {
  if (among.length < 2 || !among.includes(target)) return true;
  const own = [...heardNames(said, among).filter((hit) => hit.target === target), ...said.flatMap((_, from) => (placeAt(said, from, ORDINALS[among.indexOf(target)]) ? [{ from, count: 1 }] : []))];
  if (own.some(({ from }) => TURNED_DOWN.test(said.slice(0, from).join(' ')))) return false;
  if (own.length) return settled || said.every((word, n) => FILLER.has(word) || BESIDE.test(word) || own.some(({ from, count }) => n >= from && n < from + count));
  if (said.length > 3 || said.filter((word) => !FILLER.has(word) && !BESIDE.test(word) && !AGREED.test(word)).length > 1) return settled && !yes;
  const near = nearNames(said, among);
  return near.length === 1 && near[0] === target;
}
