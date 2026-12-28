// Whom the words after "Hey Autark" name, and whether what the model read may reach them: a name counts by its sound, a "no" behind it
// may take it back, and a name that is only told is not spoken to. The model is sure of itself too often, so what rings a phone or sends
// a message to somebody is checked here against the words themselves, in the languages the lists of spoken-words.ts know.
// Owns: who was named, who is asked about instead, and what of a dictation belongs to an order. Never: the model, the chats' data, or
// what is done in the end (spoken-command.ts).

import { heardNames, nearNames } from './spoken-names.ts';
export { heardNames } from './spoken-names.ts';
import type { CallTarget } from './auto-target.ts';
import type { SpokenPlace, SpokenReading } from './spoken-reading.ts';
import { AH, asksToRing, calling, FILLER, givenUp, lastSentence, later, MEETING, NAME_WORDS, NO_ABROAD, nothing, notRung, pieces, plain, RANG, RINGS, ringsMe, rung, saidFirst, saysSo, soundOf, tellsAt, tellsBehind, theyRing, timePieces, verb } from './spoken-words.ts';

/** Taking something back, a call out of a longer dictation, and making work out of a sentence said near the phone need more. */
export const VERY_SURE = 0.8;
export const NO = /^(nein|nee?|no|nope)$/;
/** What is said right behind a "no" that takes something back (ahead of one: AH): "no wait", "no thanks". Everything else makes it a word of its sentence: "no rush", "no idea", "no es urgente". */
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
/** What turns down the name or the word beside it. */
const NOT = /^(not|nich?t?|don|dont|never|nie|pas|kein\w{0,2}|niet|nunca|jamais)$/;
/** "Thomas, not the other one": it is not Thomas who is turned down. */
const OTHER = /^(other|ander\w*|first|second|third|erste\w?|zweite\w?|dritte\w?)$/;
/** Asked about one, a yes to "the other one" is none to them: "Ja, den anderen." rang Thomas, sure 0.99 (24.12.2026). */
const OTHER_ONE = /\b(the|den|die|der|dem|das|el|al|la|l|le|all|lo|o|a|ao|de) (other|ander\w*|otr[oa]|autre|altr[oa]|outr[oa])( (one|guy|man|woman))?$/;
/** How "Hey Autark" begins, also in other spellings – "He is late, Thomas." does not. */
const HEY = /^(h[ea][iyj]|he(?! (is|was|has|had|will|s|can|says|said|wants|needs|comes) )|ey|ei) /;
/** Words that greet: "Hey, thank you Thomas." is said to him, and what was made of our name is none of these. */
const GREETS = /^(thanks?|danke\w*|gru(ss|sse|sst)|good|guten?|morning|morgen|evening|abend|night|nacht|hello|hallo|hi|sorry|happy|frohe\w*|congratulations|gluckwunsch|bye|tschuss|welcome|willkommen)$/;
/** What may stand behind the name that ends a correction: "Lieber Clara, bitte." */
const POLITE = /^(bitte|please|warte|wait)$/;
/** … and beside it, of a message: "No, tell Clara.", "Nein, das war für Clara." */
const PASSES = /^(tell|send|write|sage?|sags|schreibe?|schick\w?|an|fur|for|that|this|was|war|him|her|ihm|ihr|should|sollte|go|gehen|wanted|wollte|t)$/;
/** With one of these a sentence of nothing else corrects whom a message is for, without a "no": "Sorry, I meant Clara." So does a "no" of another language that begins it: "Non, Clara." */
const CORRECTS = /^(mean|meant|meine|meinte|sorry|wait|warte)$/;
/** With one of these a "no" takes all of it back: "No, forget it." */
const DROPS = /^(forget|vergiss|cancel|leave|drop|skip|scratch|stopp?|lass)$/;
/** "Now with Clara.": nobody a message goes to. */
const WITH = /^(with|mit)$/;
/** A "no" that means yes: "klar, kein Problem", "why not?" */
const NO_MATTER = /\b((no|kein) (problem\w*|thema|stress|ding|sweat|biggie)|not a problem|nicht schlimm|don t (worry( about (it|that))?|ask( me)?( again)?)$|(no one|nobody|niemand\w*|keine[nr]?) (else|ander\w*)|sonst (niemand\w*|keine[nr]?)|no pasa nada|non fa niente|pas grave|no (worries|doubt|rush|hurry|hay (problema|prisa))|keine (frage|sorge|eile|hektik)|eilt (ja )?nicht|pas de presse|pas de (probleme|souci)|nie ma (problemu|sprawy)|(why|warum|wieso|pourquoi|perche|por ?que|dlaczego)( denn| auch)? (not|nicht|pas|non?|nie|nao)|(you|i) know)\b/g;
/** Gives it up or asks for somebody else, and no "no" is said: "Okay, lass es.", "Wrong person." */
const GIVES_UP = /\b(forget|vergiss|never mind|hold on|lass (es|das|mal|gut|stecken)|leave it|laisse tomber|olvidalo|dejalo|wrong|falsch\w*|(someone|somebody|jemand) (else|ander\w*)|neither|nobody|no one|none|niemand\w*|keine[nrs]?|weder)\b/;
/** Words of FILLER that may be said to somebody: "Thomas, kannst du?", "Thomas, okay." */
const SAID = /^(ich|i|me|mich|you|du|ok|okay)$/;
const small = (word: string): boolean => FILLER.has(word) || AROUND.has(word) || RATHER.has(word);
/** How many words say something of their own: no order, no "no" and nothing small. */
export const own = (words: readonly string[]): number => words.filter((word) => word.length > 1 && !small(word) && !calling(word) && !NO.test(word) && !AH.test(word) && !OFF.test(word)).length;
/** So many words beside a name are still no wish the model could know better than the lists: "Sak Thomas hier.", "Hei allt artel Thomas." */
const FEW_WORDS = 3;
/** So near behind an order to call stands what they are to be told: "Zadzwoń teraz do Thomasa i powiedz". */
const TELL_WORDS = 6;
/** A piece of the words (pieces) that ends its sentence. */
export const ENDS = /[.!?…\n]\s*$/u;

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

/** A name missing from a report is no safer than the one in the quote. The model chose a third person for a message
 * after "Gestern habe ich dem Handy gesagt. Ruf Thomas an." (24.12.2026). An explicit "Tell Hanna …" still names Hanna. */
function absentFromReport(target: CallTarget, cut: readonly string[], parts: readonly string[][]): boolean {
  if (heardNames(parts.flat(), [target]).length) return false;
  return parts.some((part, n) => RANG.test(part.join(' ')) || saidFirst(part)
    || (saysSo(cut[n - 1] ?? '') && (part.some(calling) || tellsAt(part) >= 0)));
}

/**
 * The order for `target` is told, not given: it stands right behind who said it, or it is what somebody did. "She said to me. Call Thomas and tell
 * him that the offer is ready." was read as a call twice in four looks and as a message to him twice (24.12.2026). An order beside it that is
 * given counts: "Yesterday I called Thomas. Call him again." `from`: the piece the order stands in, -1 when none is told.
 */
function toldAt(target: CallTarget, all: readonly CallTarget[], cut: readonly string[]): number {
  const parts = cut.map(plain);
  const starts = (part: readonly string[], at: number) => at >= 0 && part.slice(0, at).every((word) => FILLER.has(word) || AH.test(word));
  /** They are the one who is rung there, or it begins with a verb of calling and no name was heard: "Zadzwoń do Thomasa", "Call him". */
  const rings = (part: readonly string[]) => {
    const names = heardNames(part, all), mine = names.filter((hit) => hit.target === target);
    return names.length ? mine.some((hit) => rung(part, hit.from, hit.count)) : starts(part, part.findIndex(calling));
  };
  let from = -1;
  for (const [n, part] of parts.entries()) {
    const ring = rings(part);
    const said = saidFirst(part);
    if (!ring && !((said || starts(part, tellsAt(part))) && heardNames(part, [target]).length)) continue;
    // "And called somebody else." lost the "it". A past verb after the quote does not give the order anew.
    if (from >= 0 && ring && /^(called|phoned|rang|rung|diall?ed|rief|angerufen)$/.test(part.find(calling) ?? '')) continue;
    if (!said && !saysSo(cut[n - 1] ?? '') && !(ring && RANG.test(part.join(' ')))) return -1;
    if (from < 0) from = n;
  }
  return from;
}

/**
 * Nobody asked to ring anybody, and hardly more than a name was said: the model guessed that call, however sure it is. "Hey Autark, sag Thomas …"
 * came as "Sak Tomasja." and "Thomas.", and he was rung, sure 0.84 and 0.74 (24.12.2026). In a longer wish the model may know better, but not where only his name stands in front: "Thomas. It is about …" speaks to him.
 * Nor is it a call for now when the order is told (toldAt), when they are to ring him or are said to, when he is not to be rung (notRung), or later: "Call Thomas at nine."
 */
export function uncalled(target: CallTarget, all: readonly CallTarget[], text: string): boolean {
  const said = plain(text), [hit] = heardNames(said, [target]), cut = pieces(text), parts = cut.map(plain);
  const orders = timePieces(text).map(plain).flatMap((part) => heardNames(part, [target]).filter((one) => rung(part, one.from, one.count)).map((one) => ({ part, ...one }))); // also "Uf Thomas an."
  /** He is to ring me, or he is said to ring: no order for him. */
  const rings = cut.filter((piece, n) => (!orders.length && ringsMe(parts[n])) || heardNames(parts[n], [target]).some((one) => theyRing(piece, one.from, one.count)));
  const given = cut.some((piece, n) => parts[n].some(calling) && !rings.includes(piece));
  if (absentFromReport(target, cut, parts) || toldAt(target, all, cut) >= 0 || (!given && rings.length) || notRung(cut.findLast((_, n) => parts[n].some(calling) && heardNames(parts[n], [target]).length) ?? '')) return true;
  if (orders.length && orders.every(({ part, from, count }) => later(part.slice(from + count)) || later(part.slice(0, from).filter((word) => !small(word) && !calling(word))))) return true;
  return !orders.length && !asksToRing(said) && ((hit?.from === 0 && parts[0].length === hit.count) || own(hit ? [...said.slice(0, hit.from), ...said.slice(hit.from + hit.count)] : said) <= FEW_WORDS);
}

/**
 * Why a call the model read rings nobody yet. Nobody said that name: "Hejoter kalla." was read as a call to Thomas, sure 0.55, and he was
 * called (24.12.2026). Or a "no" that takes something back (takesBack) stands behind the last place it was heard, and who was named then
 * was not understood: "Call Thomas. … No, way klarer."
 * When the model is not very sure, any "no" behind the name does it: "Call Thomas. No klarer." rang him, sure 0.55.
 * A "no" that was misheard still leaves the other name behind the call (namedInstead).
 * A piece that gives it up does it too (givenUp), also when nobody answered what was taken back. A name with an ending is not heard as one:
 * "Zadzwoń do Thomasa. Nie, zostaw." rang him. Only a fresh order with that name can follow a cancellation without a question.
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
  if (at < 0) {
    if (sure < VERY_SURE && !name(plain(text))) return [];
    // "Zadzwoń do Clary. Nie, zadzwoń do Thomasa." A verb alone is not enough: "Call the tax guy. Don't call him."
    const like = soundOf(plain(target.name)[0] ?? '');
    const order = parts.findLastIndex((part) => like.length >= 3 && asksToRing(part) && part.some((word) => soundOf(word).startsWith(like)));
    const gone = cut.findIndex((piece, n) => n > Math.max(0, order) && (givenUp(piece) || (!/\?\s*$/.test(piece) && takesBack(parts, n, all))));
    return gone < 0 ? undefined : heardNames(parts.slice(gone).flat(), all).map((hit) => hit.target);
  }
  // "Call Thomas. Never mind. Thomas is busy." Mentioning him again does not renew the order.
  const first = parts.findIndex((part) => name(part));
  const drop = cut.findLastIndex((piece, n) => n > first && n < at && (givenUp(piece) || takesBack(parts, n, all)));
  if (drop >= 0 && !parts.slice(drop + 1).some((part, n) => {
    const hit = name(part);
    return hit && verb(part, [hit.from]) && !ringsMe(part) && !theyRing(cut[drop + 1 + n], hit.from, hit.count)
      && part.every((word, i) => FILLER.has(word) || (i >= hit.from && i < hit.from + hit.count));
  })) return heardNames(parts.slice(drop).flat(), all).map((hit) => hit.target);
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
  const dropped = behind.findIndex((part, n) => givenUp(cut[at + n], part));
  if (dropped >= 0) return heardNames(behind.slice(dropped).flat(), all).map((hit) => hit.target);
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
 * offers" names nobody – with any "no" behind it, it is none: "Ok, don't call him." rang him when the model misread it (review of 24.12.2026).
 * `instead`: a message was asked about, and "no, call him" rings. Undefined: nothing speaks against it. Else who was named.
 */
export function refused(target: CallTarget, asked: readonly CallTarget[], all: readonly CallTarget[], text: string, { yes, instead }: { yes: boolean; instead: boolean }): CallTarget[] | undefined {
  const parts = pieces(text).map((piece) => plain(plain(piece).join(' ').replace(NO_MATTER, ' '))), said = parts.flat(), lone = !instead && asked.length === 1 && asked[0] === target;
  const turnedDown = (who: CallTarget): boolean => {
    const [hit] = heardNames(said, [who]);
    if (!hit) return false;
    let start = 0; // of its piece: "Nicht Clara." turns her down, "Nie, Clara." asks for her
    for (const part of parts) if (start + part.length <= hit.from) start += part.length; else break;
    const near = said.findLastIndex((word, n) => n < hit.from && word !== 't' && !small(word) && !calling(word));
    if ((NOT.test(said[near] ?? '') && (who === target || near >= start)) || (lone && who === target && NO_ANSWER.test(said[near] ?? ''))) return true;
    const [next = '', ...rest] = said.slice(hit.from + hit.count).filter((word) => !small(word));
    if (who === target && !rest.length && next !== 'ne' && NO_ANSWER.test(next)) return true; // "Thomas, non."
    return NOT.test(next) && !OTHER.test(rest[0] ?? '') && !heardNames(rest, all.filter((one) => one !== who)).length;
  };
  const others = heardNames(said, all.filter((one) => one !== target)).map((hit) => hit.target), left = others.filter((one) => !turnedDown(one));
  /** A "ne" that ends the words asks for a nod: "Ruf ihn an, ne?" Behind a yes "sein Handy" is his, and a "wait" at the end takes it back. */
  const no = (word: string, n: number): boolean => (NO_ANSWER.test(word) && !(word === 'ne' && n > 0 && n === said.length - 1) && !(yes && /^[dms]ein$/.test(word))) || NOT.test(word);
  if (said.length > 1 && (yes || parts.at(-1)?.length === 1) && /^(wait|warte|moment|lass|stopp?)$/.test(said.at(-1) ?? '')) return left;
  if (GIVES_UP.test(said.join(' ')) && !(instead && asksToRing(said))) return left;
  if (lone && !said.some(no) && parts.some((part) => OTHER_ONE.test(part.slice(0, part.findLastIndex((word) => !small(word) && !calling(word) && !POLITE.test(word)) + 1).join(' ')))) return left;
  // somebody the question was not about, and no word sounds like their name: "Ja, die andere." about Thomas rang Builder, sure 0.99
  if (asked.length && !asked.includes(target) && !plain(target.name).some((name) => said.some((word) => soundOf(word).startsWith(soundOf(name).slice(0, 3))))) return left;
  const agreed = yes && !said.some(no) && !parts.some((part) => namedInstead(part, target, all, false).length || heardNames(part, left).some((hit) => rung(part, hit.from, hit.count)));
  if (heardNames(said, [target]).length) return turnedDown(target) || (lone && left.length && !agreed) ? left : undefined; // "Thomas? I said Clara."
  if (left.length && !agreed) return left;
  if (others.length && !left.length) return lone && said.some((word) => NO_ANSWER.test(word)) ? [] : undefined; // "Nicht Clara." leaves Thomas
  const nearly = nearlyNamed(yes ? said : ['nein', ...said], target, all);
  if (nearly.length) return nearly;
  const near = said.length < plain(text).length ? [] : nearNames(said, all, yes).filter((one) => one !== target); // not "Klar, kein Problem."
  if (near.length) return near;
  if (!said.some(no) || (instead && asksToRing(said))) return undefined;
  const uncall = said.some((word, n) => NOT.test(word) && no(word, n) && said.slice(Math.max(0, n - 2), n + 3).some(calling)); // "Don't call him."
  return yes || uncall || no(said.at(-1) ?? '', said.length - 1) || lone || !own(said.filter((word, n) => !no(word, n) && !NE_OFF.test(word))) ? [] : undefined;
}

/**
 * Who a message is for after a correction the model missed: "Tell Thomas the tiles come on Monday. No, Clara." went to Thomas. Behind his name
 * stands a "no", and with it nothing but the other name, up to a "that"; "Tell Thomas no, Clara is not coming." is a message. A misheard "no"
 * (namedInstead) and a correction without one count only in a last sentence of their own: "Mein lieber Clara.", "Sorry, I meant Clara." Nobody:
 * all of it was taken back. Undefined: it is for `target`.
 */
function toldInstead(target: CallTarget, all: readonly CallTarget[], text: string): CallTarget[] | undefined {
  const cut = pieces(text), parts = cut.map(plain), others = all.filter((one) => one !== target);
  const first = parts.findIndex((part) => heardNames(part, [target]).length > 0);
  if (first < 0) return undefined;
  /** Says nothing but a "no" and names. */
  const bare = (part: readonly string[]): boolean => {
    const names = new Set(heardNames(part, all).flatMap((hit) => part.slice(hit.from, hit.from + hit.count)));
    return part.every((word) => names.has(word) || small(word) || AH.test(word) || NO.test(word) || NOT.test(word) || NO_ABROAD.test(word) || OFF.test(word) || PASSES.test(word));
  };
  /** … of a piece that goes on with the message, what stands before it: "no, Clara that the tiles come". */
  const head = (part: readonly string[]): readonly string[] => (bare(part) ? part : part.slice(0, Math.max(0, part.findLastIndex((word, n) => /^(that|da?ss?)$/.test(word) && bare(part.slice(0, n))))));
  /** Who is named there, and neither turned down nor only with somebody: "not Clara", "now with Clara". */
  const named = (words: readonly string[]) => heardNames(words, others).filter(({ from }) => !NOT.test(words[from - 1] ?? '') && !WITH.test(words[from - 1] ?? '')).map((hit) => hit.target);
  const [hit] = heardNames(parts[first], [target]);
  const behind = [parts[first].slice(hit.from + hit.count), ...parts.slice(first + 1)]; // "Tell Thomas no, wait, Clara, …"
  for (let n = 0; n < behind.length; n++) {
    if (!takesBack(behind, n, all)) continue;
    // the "no" may stand behind more: "… on Monday no, Clara."
    const part = behind[n], run = [...head(bare(part) ? part : part.slice(Math.max(0, part.findLastIndex(nope))))];
    let next = n + 1;
    for (; next < behind.length && bare(behind[next]); next++) run.push(...behind[next]);
    run.push(...head(behind[next] ?? []));
    const instead = named(run);
    if (instead.length) return instead;
    n = next - 1; // no piece of the run names anybody
  }
  const last = parts.length - 1;
  let start = last; // of the last sentence
  while (start > first && !ENDS.test(cut[start - 1])) start--;
  if (start <= first) return undefined;
  const sentence = parts.slice(start).flat();
  if (bare(sentence)) {
    const turned = sentence.some((word, n) => NOT.test(word) && heardNames(sentence.slice(n + 1), [target])[0]?.from === 0); // "Not Thomas, Clara."
    const instead = turned || sentence.some((word, n) => CORRECTS.test(word) && !/^f[ou]r$/.test(sentence[n + 1] ?? '')) ? named(sentence) : NO_ABROAD.test(sentence[0]) ? named(sentence.slice(1)) : [];
    if (instead.length) return instead;
    if (nope(sentence[0]) && !heardNames(sentence, all).length && sentence.some((word) => DROPS.test(word) || NOT.test(word))) return [];
  }
  const instead = ENDS.test(cut[last - 1]) && named(parts[last]).length ? namedInstead(parts[last], target, all, false) : [];
  return instead.length ? instead : undefined;
}

/**
 * Why a message the model read does not go to `target` by itself: no word asks to pass something on, and the name stands there alone or as the one
 * who is rung. "I said to the phone. Call Thomas. And it called somebody else." was written to Thomas, "Called Thomas. … no, wait, Clara." to
 * Clara (24.12.2026). `whom`: what to ask back instead, about `among`; none for what is only told. `from`: the piece the order stands in.
 * Undefined: the words write to them ("Thomas, the tiles come on Monday").
 */
export function unwritten(target: CallTarget, all: readonly CallTarget[], text: string): { whom?: 'call' | 'tell'; among: CallTarget[]; from: number } | undefined {
  const cut = pieces(text), parts = cut.map(plain);
  const instead = toldInstead(target, all, text);
  if (instead) return { whom: 'tell', among: [...instead, target], from: 0 };
  if (absentFromReport(target, cut, parts)) return { among: [target], from: 0 };
  // whatever the verb ahead of the name; "Thomas nichts geht mehr" has none
  const firstName = soundOf(plain(target.name)[0] ?? '');
  if (parts.some((part) => {
    const [hit] = heardNames(part, [target]);
    const from = hit?.from ?? part.findIndex((word) => firstName && soundOf(word).startsWith(firstName));
    if (from <= 0) return false;
    const ahead = part.slice(0, from);
    return own(ahead) > 0 && nothing(ahead, part.slice(from + (hit?.count ?? 1)));
  })) return { among: [target], from: 0 };
  if (parts.some((part) => tellsAt(part) >= 0)) {
    const from = toldAt(target, all, cut);
    return from < 0 ? undefined : { whom: parts[from].some(calling) ? 'call' : 'tell', among: [target], from };
  }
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
  if (HEY.test(words.join(' ')) && !words.some((word) => GREETS.test(word)) && last && last.from + last.count === close && last.from > 1 && last.from <= FEW_WORDS + 1) return { whom: 'call', among: [target], from: 0 };
  const isRung = (part: readonly string[], who: CallTarget, bent = false) => places(part, who, bent).some((one) => rung(part, one.from, one.count));
  const first = parts.findIndex((part) => places(part, target).length > 0), order = parts.findIndex((part) => isRung(part, target));
  const after = order < 0 ? [] : namedInstead(parts[parts.length - 1], target, all, true); // "kalde Thomas Snow. Clara." was "call Thomas, no, wait, Clara." (28.12.2026)
  // "Ruf Thomas an. Mein lieber Clara.": the misheard "no" (namedInstead) counts only at the end, behind somebody who is rung
  const swapped = first > 0 && first === parts.length - 1 && all.some((one) => one !== target && namedInstead(parts[first], one, all, true).includes(target) && parts.slice(0, first).some((part) => isRung(part, one)));
  const no = swapped ? first : parts.findLastIndex((_, n) => n <= first && takesBack(parts, n, all));
  const ahead = no < 0 ? [] : heardNames(parts.slice(0, no + 1).flat(), all.filter((one) => one !== target)).map((hit) => hit.target);
  if (after.length || ahead.length) {
    const from = after.length ? order : parts.findIndex((part) => ahead.some((one) => isRung(part, one)));
    return { whom: from < 0 ? 'tell' : 'call', among: after.length ? [...after, target] : [target, ...ahead], from: Math.max(0, from) };
  }
  const bent = first < 0, from = parts.findIndex((part) => isRung(part, target, bent));
  if (from < 0 || parts.some((part) => places(part, target, bent).some((one) => !rung(part, one.from, one.count)))) return undefined;
  // an order that was only misheard stands at the start, behind what became of our name at most ("Hey, Oliver, called Thomas.")
  // … and one that ends the words may be meant after all: "He says he is free now. Call Thomas." (read as a message 2 of 3 times)
  const [hit] = heardNames(parts[from], [target]);
  const ends = from === parts.length - 1 && !!hit && parts[from].every((word, n) => FILLER.has(word) || (n >= hit.from && n < hit.from + hit.count));
  const told = ends ? saysSo(cut[from - 1] ?? '') : parts.slice(0, from).flat().filter((word) => !FILLER.has(word) && !AH.test(word)).length > 1;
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
    return tellsBehind((hit ? behind.slice(hit.from + hit.count) : behind).slice(0, TELL_WORDS));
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
