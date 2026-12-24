// Whom the words after "Hey Autark" name, and whether what the model read may reach them: a name counts by its sound, a "no" behind it
// may take it back, and a name that is only told is not spoken to. The model is sure of itself too often, so what rings a phone or sends
// a message to somebody is checked here against the words themselves, in the languages the lists of spoken-words.ts know.
// Owns: who was named, who is asked about instead, and what of a dictation belongs to an order. Never: the model, the chats' data, or
// what is done in the end (spoken-command.ts).

import type { CallTarget } from './auto-target.ts';
import type { SpokenPlace, SpokenReading } from './spoken-reading.ts';
import { asksToRing, calling, FILLER, lastSentence, MEETING, pieces, plain, RINGS, rung, soundOf, tellsAt, verb } from './spoken-words.ts';

/** The bent name is so many words at most; more is no name. */
export const NAME_WORDS = 5;
/** Taking something back, a call out of a longer dictation, and making work out of a sentence said near the phone need more. */
export const VERY_SURE = 0.8;
export const NO = /^(nein|nee?|no|nope)$/;
/** What is said ahead of a "no" that takes something back: "ach nein", "wait, no". */
const AH = /^(a+h*|ach|a?h+m*|eh|oh|uh|u+m|na|well|sorry|und|and|aber|but|oder|or|wait|warte|moment)$/;
/** … and right behind one: "no wait", "no thanks". Everything else makes it a word of its sentence: "no rush", "no idea", "no es urgente". */
const OFF = /^(wait|warte|thanks?|stop|forget|never|don|not|leave|let|cancel|skip|drop|actually|instead|scratch|hang|hold|nothing|gracias|dejalo|olvidalo|cancela|mejor)$/;
/** … and behind a "ne", which is a no only there and before a name alone. */
const NE_OFF = /^(lass|vergiss|stopp?|nicht|warte|egal)$/;
export const AROUND = new Set(['one', 'number', 'nummer', 'nr', 'it', 's', 'is', 'es', 'ist', 'mean', 'meant', 'meine', 'meinte']);
/** "No, rather Clara", "nein, lieber Clara". */
const RATHER = new Set(['rather', 'actually', 'lieber', 'eher', 'besser', 'doch', 'mejor', 'plutot']);
/** What a recognizer makes of a "no": "mein", "kein", "now", "know". "Not" and "nur" are words of their own: "Thomas, not Clara". */
const LIKE_NO = /^(?!not|nie|nur)(n[aeiou]\w{0,2}|\w?ein|know)$/;
/** A "no" as an answer: what a recognizer makes of it ("Mein.", "Kein."), and short ones of other languages. Anywhere else these are words of their own. */
const NO_ANSWER = /^(nein|nee?|no|nope|[dkmsw]ein|n[ao][hijmno]|ne[ijmn]|nie|know|njet|nyet|hay[iı]r)$/;
/** What turns down the name or the word beside it, and what makes a yes of that: "why not?" */
const NOT = /^(not|nich?t?|don|dont|never|nie|pas|kein\w{0,2}|niet|nunca|jamais)$/;
const WHY = /^(why|warum|wieso|pourquoi)$/;
/** "Thomas, not the other one": it is not Thomas who is turned down. */
const OTHER = /^(other|ander\w*|first|second|third|erste\w?|zweite\w?|dritte\w?)$/;
/** How "Hey Autark" begins, also in other spellings. */
const HEY = /^(h[ea][iyj]|he|ey|ei)$/;
/** What may stand behind the name that ends a correction: "Lieber Clara, bitte." */
const POLITE = /^(bitte|please|warte|wait)$/;
/** … and beside it, of a message: "No, tell Clara." */
const PASSES = /^(tell|send|write|sage?|sags|schreibe?|schick\w?|an|fur|for)$/;
/** Words of FILLER that may be said to somebody: "Thomas, kannst du?", "Thomas, okay." */
const SAID = /^(ich|i|me|mich|you|du|ok|okay)$/;
const small = (word: string): boolean => FILLER.has(word) || AROUND.has(word) || RATHER.has(word);
/** How many words say something of their own: no order, no "no" and nothing small. */
const own = (words: readonly string[]): number => words.filter((word) => word.length > 1 && !small(word) && !calling(word) && !NO.test(word) && !AH.test(word) && !OFF.test(word)).length;
/** So many words beside a name are still no wish the model could know better than the lists: "Sak Thomas hier.", "Hei allt artel Thomas." */
const FEW_WORDS = 3;
/** So near behind an order to call stands what they are to be told: "Zadzwoń teraz do Thomasa i powiedz". */
const TELL_WORDS = 6;
/** A piece of the words (pieces) that ends its sentence. */
export const ENDS = /[.!?…\n]\s*$/u;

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

/** "ne" is a no only as an answer: "Ruf Thomas an, ne?" asks for a nod, and in French and Turkish it is another word. */
const nope = (word: string | undefined): boolean => word !== undefined && word !== 'ne' && NO.test(word);

/**
 * Piece `n` takes back what was said: it begins with a "no" that stands alone ("Oh no,"), before a name ("no, I mean Clara") or before OFF,
 * or it ends with one and only "wait" or a name comes after it ("… the new kitchen no, wait, Clara"). "Call Thomas. No rush." asked back, and
 * that is what people say every day (24.12.2026). `loose`: a name anywhere behind the "no" will do: "No I meant Clara", without its comma.
 */
function takesBack(parts: readonly (readonly string[])[], n: number, all: readonly CallTarget[], loose = false): boolean {
  const part = parts[n], next = parts[n + 1];
  /** The first word of its own is a name. */
  const named = (words: readonly string[]) => { const own = words.slice(Math.max(0, words.findIndex((word) => !small(word)))); return heardNames(own, all).some((hit) => hit.from === 0); };
  if (part.some((word, at) => nope(word) && /^(wait|warte)$/.test(part[at + 1] ?? ''))) return true;
  const at = part.findIndex((word) => !AH.test(word) && !FILLER.has(word));
  if (part[at] === 'ne') { // "Ne, Clara." – not "Ne, der wartet schon."
    const [own = []] = [part.slice(at + 1), ...parts.slice(n + 1)].map((words) => words.filter((word) => !small(word) && (NE_OFF.test(word) || !AH.test(word)))).filter((words) => words.length);
    const bare = own.filter((word) => !AH.test(word)); // "Ne, Clara warte." names her too, with no comma
    if (NE_OFF.test(own[0] ?? '') || heardNames(bare, all).some((hit) => hit.count === bare.length)) return true;
  }
  if (nope(part[at])) {
    if (part[at] !== 'no') return !/^(sagen|gesagt)$/.test(part[at + 1] ?? ''); // "no" is also a word before a noun or a verb, "nein" only beside "sagen"
    const rest = part.slice(at + 1), first = rest.find((word) => !small(word));
    if (first === undefined || nope(first) || AH.test(first) || OFF.test(first) || named(rest) || (loose && heardNames(rest, all).length > 0)) return true;
  }
  return nope(part.at(-1)) && !!next?.length && (next.every((word) => AH.test(word)) || (next.length <= NAME_WORDS && named(next)));
}

/**
 * Who a short piece names instead of `target`: it ends with their name and has one word more at most, one that sounds like a "no" or stands
 * beside a "rather". "Ruf Thomas an. Nein, lieber Clara." was heard "Mein lieber Clara.", and Thomas was called (24.12.2026). `alone`: the bare
 * name does it too, which it does in a piece of its own and not in "Call Thomas and Clara".
 */
function namedInstead(part: readonly string[], target: CallTarget, all: readonly CallTarget[], alone: boolean): CallTarget[] {
  const end = part.findLastIndex((word) => !POLITE.test(word)) + 1;
  const hits = heardNames(part, all.filter((one) => one !== target)).filter((hit) => hit.from + hit.count === end);
  const ahead = part.slice(0, hits[0]?.from ?? 0), own = ahead.filter((word) => !small(word) && !AH.test(word));
  const no = ahead.some((word) => RATHER.has(word) || LIKE_NO.test(word));
  return own.length > 1 || !(no || (alone && !own.length)) ? [] : hits.map((hit) => hit.target);
}

/**
 * Who a short piece behind a "no" may name with a badly heard name: "Nie klarwarte." and "No var det klarer." were "Nein, Clara, warte." and "No, wait,
 * Clara.", and Thomas was rung, sure 0.83 and 0.86 (24.12.2026). A word that begins as the name does is enough there, because it only leads to a question –
 * but only the last one, and no shorter than the name: "mein Handy ist leer" is not Hanna, "na klar" not Clara. With a "warte" grown onto it, or
 * right behind it, less of the name will do ("Ni klawate.", "Nie klar warte."), and "klappt" is still none. Behind a "ne" only that counts: it is a "not" too.
 */
function nearlyNamed(part: readonly string[], target: CallTarget, all: readonly CallTarget[]): CallTarget[] {
  const at = part.findIndex((word) => NO.test(word) || word === 'nie' || LIKE_NO.test(word));
  if (at < 0 || part.length - at - (part.at(-1) === 'warte' ? 1 : 0) > NAME_WORDS || !part.slice(0, at).every((word) => small(word) || AH.test(word))) return [];
  const last = part.slice(at + 1).filter((word) => !small(word) && !AH.test(word)).at(-1) ?? '';
  const said = soundOf(last), grown = soundOf(/^(.{3,})[wv]ar?te?$/.exec(last)?.[1] ?? (part.at(-2) === last && part.at(-1) === 'warte' ? last : ''));
  return all.filter((one) => {
    const name = soundOf(plain(one.name)[0] ?? '');
    return one !== target && ((part[at] !== 'ne' && name.length > 3 && said.length >= name.length && said.startsWith(name.slice(0, 4))) || (grown.length > 2 && name.startsWith(grown)));
  });
}

/**
 * Nobody asked to ring anybody, and hardly more than a name was said: the model guessed that call, however sure it is. "Hey Autark, sag Thomas …"
 * came as "Sak Tomasja." and "Thomas.", and he was rung, sure 0.84 and 0.74 (24.12.2026). In a longer wish the model may know better.
 */
export function uncalled(target: CallTarget, text: string): boolean {
  const said = plain(text), [hit] = heardNames(said, [target]);
  const left = pieces(text).map(plain).some((part) => heardNames(part, [target]).some((one) => rung(part, one.from, one.count))); // "Uf Thomas an."
  return !left && !asksToRing(said) && own(hit ? [...said.slice(0, hit.from), ...said.slice(hit.from + hit.count)] : said) <= FEW_WORDS;
}

/**
 * Why a call the model read rings nobody yet. Nobody said that name: "Hejoter kalla." was read as a call to Thomas, sure 0.55, and he was
 * called (24.12.2026). Or a "no" that takes something back (takesBack) stands behind the last place it was heard, and who was named then
 * was not understood: "Call Thomas. … No, way klarer."
 * When the model is not very sure, any "no" behind the name does it: "Call Thomas. No klarer." rang him, sure 0.55.
 * A "no" that was misheard still leaves the other name behind the call (namedInstead).
 * The same holds without such a "no" where the name stands only in a call that was taken back (`back`), with another one behind it or
 * with nobody: "Appelle Thomas. Non, laisse tomber."
 * And a "no" corrects a tale as well: "Yesterday I called Thomas. … No, wait, it was Clara." was read as a call to Clara, 9 of 10 times. So a name
 * that only stands behind one, with another ahead of it and no verb of calling, counts where an order was taken back (`back`), else it is asked.
 * Undefined: nothing speaks against the call. Else who else it may have been, the likelier ones first.
 */
export function unheard(target: CallTarget, all: readonly CallTarget[], text: string, { sure, back }: Pick<SpokenReading, 'sure' | 'back'>): CallTarget[] | undefined {
  const cut = pieces(text), parts = cut.map(plain);
  const name = (part: readonly string[]) => heardNames(part, [target])[0];
  const at = parts.findLastIndex((part) => name(part));
  if (at < 0) return sure >= VERY_SURE || name(plain(text)) ? undefined : [];
  let rest = parts[at];
  for (let hit = name(rest); hit; hit = name(rest)) rest = rest.slice(hit.from + hit.count);
  const behind = [rest, ...parts.slice(at + 1)];
  const from = behind.findIndex((part, n) => takesBack(behind, n, all, true) || (sure < VERY_SURE && part.some(nope)));
  if (from >= 0) return heardNames(behind.slice(from).flat(), all).map((hit) => hit.target);
  const other = behind.flatMap((part, n) => namedInstead(part, target, all, n > 0));
  if (other.length) return other;
  const nearly = behind.flatMap((part, n) => {
    const words = [...part], next = behind.slice(n + 1);
    if (words.length === 1) words.push(...(next.shift() ?? [])); // "Nie, klarwarte."
    if (next[0]?.join() === 'warte') words.push('warte'); // "Ni klar, warte."
    return nearlyNamed(words, target, all);
  });
  if (nearly.length) return nearly;
  let start = at; // of the sentence that names them
  while (start > 0 && !ENDS.test(cut[start - 1])) start--;
  if (back) {
    const mine = parts.length - at;
    if (!back.some((one) => one.at === mine)) return undefined;
    const others = heardNames(behind.flat(), all).map((hit) => hit.target);
    if (others.length) return others;
    // they are who was named instead when the order stands before them, and for somebody else: "Call Thomas. No, wait, Clara. It is about the offer."
    const order = fromOrder(cut, back, all).map((one) => parts.length - one.at).filter((n) => n < at);
    const instead = order.some((n) => n < start || heardNames(parts[n], all).length > 0) && !order.some((n) => name(parts[n]));
    return !instead && back.some((one) => one.at < mine) ? [] : undefined;
  }
  const sentence = parts.slice(start, at + 1);
  const names = heardNames(sentence.flat(), [target]).map((hit) => hit.from);
  const ahead = sentence.some((_, n) => takesBack(sentence, n, all, true)) && !verb(sentence.flat(), names) ? heardNames(parts.slice(0, start).flat(), all.filter((one) => one !== target)) : [];
  return ahead.length ? [target, ...ahead.map((hit) => hit.target)] : undefined;
}

/**
 * Why an answer to a question back does not reach `target` yet, however sure the model is: only somebody else is named ("Call Thomas?" – "Mein
 * lieber Clara.", "Klarer."), they are turned down ("Nicht Thomas."), or it was a "no", also a misheard one ("Nie.", "Nein, klarer."). `asked`:
 * whom the question was about; with two of them "no, the one with the taxes" still picks one. `yes`: it begins with one, and "yes, about the
 * offers" names nobody. `instead`: a message was asked about, and "no, call him" rings. Undefined: nothing speaks against it. Else who was named.
 */
export function refused(target: CallTarget, asked: readonly CallTarget[], all: readonly CallTarget[], text: string, { yes, instead }: { yes: boolean; instead: boolean }): CallTarget[] | undefined {
  const parts = pieces(text).map(plain), said = parts.flat(), lone = !instead && asked.length === 1 && asked[0] === target;
  const turnedDown = (who: CallTarget): boolean => {
    const [hit] = heardNames(said, [who]);
    if (!hit) return false;
    let start = 0; // of its piece: "Nicht Clara." turns her down, "Nie, Clara." asks for her
    for (const part of parts) if (start + part.length <= hit.from) start += part.length; else break;
    const near = said.findLastIndex((word, n) => n < hit.from && word !== 't' && !small(word) && !calling(word));
    if ((NOT.test(said[near] ?? '') && !WHY.test(said[near - 1] ?? '') && (who === target || near >= start)) || (lone && who === target && NO_ANSWER.test(said[near] ?? ''))) return true;
    const [next = '', ...rest] = said.slice(hit.from + hit.count).filter((word) => !small(word));
    if (who === target && !rest.length && next !== 'ne' && NO_ANSWER.test(next)) return true; // "Thomas, non."
    return NOT.test(next) && !OTHER.test(rest[0] ?? '') && !heardNames(rest, all.filter((one) => one !== who)).length;
  };
  const others = heardNames(said, all.filter((one) => one !== target)).map((hit) => hit.target), left = others.filter((one) => !turnedDown(one));
  if (heardNames(said, [target]).length) return turnedDown(target) ? left : undefined;
  /** A "ne" that ends the words asks for a nod: "Ruf ihn an, ne?" */
  const no = (word: string, n: number): boolean => (NO_ANSWER.test(word) && !(word === 'ne' && n > 0 && n === said.length - 1)) || (NOT.test(word) && !WHY.test(said[n - 1] ?? ''));
  const agreed = yes && !said.some((word) => NO_ANSWER.test(word)) && !parts.some((part) => namedInstead(part, target, all, false).length || heardNames(part, left).some((hit) => rung(part, hit.from, hit.count)));
  if (left.length && !agreed) return left;
  if (others.length && !left.length) return lone && said.some((word) => NO_ANSWER.test(word)) ? [] : undefined; // "Nicht Clara." leaves Thomas
  const nearly = nearlyNamed(yes ? said : ['nein', ...said], target, all);
  if (nearly.length) return nearly;
  if (!said.some(no) || (instead && asksToRing(said))) return undefined;
  return no(said.at(-1) ?? '', said.length - 1) || (lone && !yes) || !own(said.slice(yes ? 1 : 0).filter((word, n) => !no(word, n + (yes ? 1 : 0)) && !NE_OFF.test(word))) ? [] : undefined;
}

/**
 * Who a message is for after a correction the model missed: "Tell Thomas the tiles come on Monday. No, Clara." went to Thomas. Behind his name
 * stands a "no", and with it nothing but the other name; "Tell Thomas no, Clara is not coming." is a message. A misheard "no" (namedInstead)
 * counts only in a last sentence of its own: "Mein lieber Clara."
 */
function toldInstead(target: CallTarget, all: readonly CallTarget[], text: string): CallTarget[] {
  const cut = pieces(text), parts = cut.map(plain), others = all.filter((one) => one !== target);
  const first = parts.findIndex((part) => heardNames(part, [target]).length > 0);
  if (first < 0) return [];
  /** Says nothing but a "no" and names. */
  const bare = (part: readonly string[]): boolean => {
    const names = new Set(heardNames(part, all).flatMap((hit) => part.slice(hit.from, hit.from + hit.count)));
    return part.every((word) => names.has(word) || small(word) || AH.test(word) || NO.test(word) || NOT.test(word) || OFF.test(word) || PASSES.test(word));
  };
  for (let n = first + 1; n < parts.length; n++) {
    if (!takesBack(parts, n, all)) continue;
    // the "no" may end a piece that says more: "… on Monday no, Clara."
    const run = bare(parts[n]) ? [parts[n]] : [];
    for (let next = n + 1; next < parts.length && bare(parts[next]); next++) run.push(parts[next]);
    const named = heardNames(run.flat(), others).map((hit) => hit.target);
    if (named.length) return named;
  }
  const last = parts.length - 1;
  return last > first && ENDS.test(cut[last - 1]) ? namedInstead(parts[last], target, all, false) : [];
}

/**
 * Why a message the model read does not go to `target` by itself: no word asks to pass something on, and the name stands there alone or as the one
 * who is rung. "I said to the phone. Call Thomas. And it called somebody else." was written to Thomas, "Called Thomas. … no, wait, Clara." to
 * Clara (24.12.2026). `whom`: what to ask back instead, about `among`; none for what is only told. `from`: the piece the order stands in.
 * Undefined: the words write to them ("Thomas, the tiles come on Monday").
 */
export function unwritten(target: CallTarget, all: readonly CallTarget[], text: string): { whom?: 'call' | 'tell'; among: CallTarget[]; from: number } | undefined {
  const parts = pieces(text).map(plain);
  const instead = toldInstead(target, all, text);
  if (instead.length) return { whom: 'tell', among: [...instead, target], from: 0 };
  if (parts.some((part) => tellsAt(part) >= 0)) return undefined;
  /** Where the name stands in a piece; `bent`: with an ending ("do Thomasa"). */
  const places = (part: readonly string[], who: CallTarget, bent = false): { from: number; count: number }[] => {
    const like = soundOf(plain(who.name)[0] ?? '').slice(0, 3);
    if (bent) return like.length < 3 ? [] : part.flatMap((word, from) => (soundOf(word).startsWith(like) ? [{ from, count: 1 }] : []));
    const hits: { from: number; count: number }[] = [];
    for (let at = 0, hit = heardNames(part, [who])[0]; hit; hit = heardNames(part.slice(at), [who])[0]) { hits.push({ from: at + hit.from, count: hit.count }); at += hit.from + hit.count; }
    return hits;
  };
  // "Hey, haut er grov Thomas an." – without the bent name "Thomas an." was left, and that was sent to him as a message (24.12.2026)
  const words = parts.flat(), named = places(words, target);
  if (named.length && words.every((word, n) => (FILLER.has(word) && !MEETING.has(word) && !SAID.test(word)) || named.some((one) => n >= one.from && n < one.from + one.count))) return { whom: 'call', among: [target], from: 0 };
  // … and "Hey, haut er grov Thomas." lost the "an" too: behind a "hey" stands what was made of our name, and he only ends it
  const close = words.findLastIndex((word) => !POLITE.test(word)) + 1, last = named.at(-1);
  if (HEY.test(words[0] ?? '') && last && last.from + last.count === close && last.from > 1 && last.from <= FEW_WORDS + 1) return { whom: 'call', among: [target], from: 0 };
  const isRung = (part: readonly string[], who: CallTarget, bent = false) => places(part, who, bent).some((one) => rung(part, one.from, one.count));
  const first = parts.findIndex((part) => places(part, target).length > 0);
  // "Ruf Thomas an. Mein lieber Clara.": the misheard "no" (namedInstead) counts only at the end, behind somebody who is rung
  const swapped = first > 0 && first === parts.length - 1 && all.some((one) => one !== target && namedInstead(parts[first], one, all, true).includes(target) && parts.slice(0, first).some((part) => isRung(part, one)));
  const no = swapped ? first : parts.findLastIndex((_, n) => n <= first && takesBack(parts, n, all));
  const ahead = no < 0 ? [] : heardNames(parts.slice(0, no + 1).flat(), all.filter((one) => one !== target)).map((hit) => hit.target);
  if (ahead.length) {
    const from = parts.findIndex((part) => ahead.some((one) => isRung(part, one)));
    return { whom: from < 0 ? 'tell' : 'call', among: [target, ...ahead], from: Math.max(0, from) };
  }
  const bent = first < 0;
  const from = parts.findIndex((part) => isRung(part, target, bent));
  if (from < 0 || parts.some((part) => places(part, target, bent).some((one) => !rung(part, one.from, one.count)))) return undefined;
  // an order that was only misheard stands at the start, behind what became of our name at most ("Hey, Oliver, called Thomas.")
  // … and one that ends the words may be meant after all: "He says he is free now. Call Thomas." (read as a message 2 of 3 times)
  const [hit] = heardNames(parts[from], [target]);
  const ends = from === parts.length - 1 && !!hit && parts[from].every((word, n) => FILLER.has(word) || (n >= hit.from && n < hit.from + hit.count));
  const told = !ends && parts.slice(0, from).flat().filter((word) => !FILLER.has(word) && !AH.test(word)).length > 1;
  return { ...(told ? {} : { whom: 'call' as const }), among: [target], from };
}

/**
 * Whether more was said than to ring one of `among`: "Call Thomas and say the tiles come on Monday." That goes along with a question back, else
 * it is gone with the "no" to it (24.12.2026). Where no name was heard, and behind a "no", two words may be a bent one ("Hejoter kalla.", "No, way klarer.").
 * The others of `among` and a misheard "no" say nothing of their own: "Call Thomas. Know, Clara."
 */
export function saysMore(said: readonly string[], among: readonly CallTarget[]): boolean {
  const no = said.findIndex((word, n) => NO.test(word) && heardNames(said.slice(0, n), among).length > 0);
  const order = no < 0 ? said : said.slice(0, no), [hit] = heardNames(order, among);
  if (no >= 0 && own(said.slice(no)) > 2) return true;
  // one word ahead of the order is what was made of our name
  const names = new Set(heardNames(order, among).flatMap((one) => order.slice(one.from, one.from + one.count)));
  return hit ? own(order.slice(hit.from + hit.count).filter((word) => !names.has(word) && !LIKE_NO.test(word))) > 0 || own(order.slice(0, hit.from)) > 1 : own(order) > 2;
}

/**
 * The order to ring `target` goes on with what to tell them: "Call Thomas and tell him that …". While he still speaks that is no order yet, though the
 * model read a call out of it, sure 0.97, 6 of 48 times (spoken-amid-eval.ts, 24.12.2026): the phone would ring in the middle of his sentence.
 */
export function tellsOn(target: CallTarget, text: string): boolean {
  const said = plain(text);
  return said.some((word, n) => {
    if (!calling(word) && !RINGS.has(word)) return false;
    const behind = said.slice(n + 1), [hit] = heardNames(behind, [target]);
    return tellsAt((hit ? behind.slice(hit.from + hit.count) : behind).slice(0, TELL_WORDS)) >= 0;
  });
}

/** Those that `said` may mean as well as `picked`: a name that sounds the same, or the same first name when no more of it was said – or when it was, and it is theirs. */
export function alike(picked: Pick<SpokenPlace, 'id'>, all: readonly CallTarget[], said: readonly string[]): CallTarget[] {
  const target = all.find((one) => one.id === picked.id);
  if (!target) return []; // a task
  const first = (one: CallTarget) => soundOf(plain(one.name)[0] ?? '');
  const hits = heardNames(said, all.filter((one) => first(one) === first(target))).map((hit) => hit.target);
  return all.filter((one) => one !== target && (soundOf(one.name) === soundOf(target.name) || hits.includes(one)));
}

/**
 * What stands around the order for `target`: the last sentence, or the one that names it when talk went on behind it. That talk is the
 * person's or a television's, nobody can tell: it is kept with a dictation before the order, and alone it is not worth a draft.
 * "Thomas has not answered since Monday. Call him.": the sentence with the name is dictation, and it stays.
 */
export function orderIn(text: string, target: CallTarget, amid = false): { before: string; after: string } {
  const sentences = text.match(/[^.!?…\n]+[.!?…\s]*/gu) ?? [text];
  const names = (sentence: string) => heardNames(plain(sentence), [target]).filter((hit) => hit.full).map((hit) => hit.from);
  let at = sentences.findLastIndex((one) => { const from = names(one); return from.length > 0 && verb(plain(one), from) !== undefined; });
  const naming = sentences.findLastIndex((one) => names(one).length > 0);
  if (at < 0 && naming === sentences.length - 1) at = naming;
  const around = (to: number, from: number) => ({ before: sentences.slice(0, to).join('').trim(), after: sentences.slice(from).join('').trim() });
  if (at >= 0) return around(at, at + 1);
  return amid && naming >= 0 ? around(naming + 1, naming + 1) : { before: lastSentence(text).before, after: '' }; // which one says "him" nobody can tell there: all of it stays
}

/** The pieces taken back, without the end of a sentence that stands before the order itself: "The tiles come on Monday, and the plumber needs the plan. Call Thomas. No, Clara." lost its second half once in five times, and a lost dictation is worse than a stray one. The order is the first piece that names somebody. */
export function fromOrder(own: readonly string[], back: NonNullable<SpokenReading['back']>, all: readonly CallTarget[]): NonNullable<SpokenReading['back']> {
  const order = own.findIndex((piece, n) => back.some((one) => one.at === own.length - n) && heardNames(plain(piece), all).length > 0);
  let kept = back;
  for (let n = 1; n < order; n++) if (!ENDS.test(own[n - 1]) && !kept.some((one) => one.at === own.length - n + 1)) kept = kept.filter((one) => one.at !== own.length - n);
  return kept;
}

/** `part` without what belongs to a call that was taken back. `behind`: so many pieces stand from its start to the end of all words; the reading counts from there, because a bent name may be gone from their start. */
export function untaken(part: readonly string[], behind: number, back: NonNullable<SpokenReading['back']>): string {
  const flat = (words: string) => plain(words).join(' ');
  return part.filter((piece, n) => !back.some((one) => one.at === behind - n && flat(one.text).endsWith(flat(piece)))).join('').replace(/[\s,;:]+$/u, '');
}
