// What stands around an order to call, and whether somebody else was named in it: "Call Clara. Buy milk.", "Call Claire." read as Clara.
// Owns: which sentence is the order, what behind it stays on the phone, and a first name that is not the target's. Never: the model, or what
// is done in the end (spoken-command.ts).

import type { CallTarget } from './auto-target.ts';
import { heardNames, nearNames } from './spoken-names.ts';
import { GREETS, NO_ANSWER, own } from './spoken-whom.ts';
import { AH, calling, lastSentence, pieces, plain, rung, soundOf, tellsBehind, verb } from './spoken-words.ts';

/**
 * What stands around the order for `target`: the last sentence, or the one that names it when talk went on behind it.
 * "Thomas has not answered since Monday. Call him.": the sentence with the name is dictation, and it stays.
 * Where the name was heard as another word ("Ruf klare an. mich kaufen."), the sentence that asks to ring is the order.
 */
export function orderIn(text: string, target: CallTarget, amid = false): { before: string; after: string } {
  const sentences = text.match(/[^.!?…\n]+[.!?…\s]*/gu) ?? [text];
  const names = (sentence: string) => heardNames(plain(sentence), [target]).filter((hit) => hit.full).map((hit) => hit.from);
  let at = sentences.findLastIndex((one) => { const from = names(one); return from.length > 0 && verb(plain(one), from) !== undefined; });
  const naming = sentences.findLastIndex((one) => names(one).length > 0);
  if (at < 0 && naming === sentences.length - 1) at = naming;
  if (at < 0 && naming < 0) at = sentences.findLastIndex((one) => plain(one).some(calling));
  if (at < 0 && naming < 0) at = sentences.findLastIndex((one) => plain(one).at(-1) === 'an'); // "krufklare an."
  const around = (to: number, from: number) => ({ before: sentences.slice(0, to).join('').trim(), after: sentences.slice(from).join('').trim() });
  if (at >= 0) return around(at, at + 1);
  return amid && naming >= 0 ? around(naming + 1, naming + 1) : { before: lastSentence(text).before, after: '' }; // which one says "him" nobody can tell there: all of it stays
}

/**
 * What was said behind an order to call and stays on the phone although nothing was dictated before it: "Ruf klare an. mich kaufen." rang Clara,
 * and the milk was gone (28.12.2026). Nothing of a "no" and what it corrects ("Mein lieber Hanna, bitte."), a bare name, a thank-you, or a
 * message to them too short to be one ("Tell him no.").
 */
export function behindCall(after: string, all: readonly CallTarget[], few: number): string {
  const words = plain(after), named = new Set(heardNames(words, all).flatMap((hit) => words.slice(hit.from, hit.from + hit.count)));
  const says = own(words.filter((word) => !named.has(word) && !GREETS.test(word) && !NO_ANSWER.test(word)));
  const no = words.find((word) => !AH.test(word)) ?? '';
  if (!says || (NO_ANSWER.test(no) && (says < 2 || no.startsWith('n'))) || (tellsBehind(words) && words.length <= few)) return '';
  return after;
}

/** Common first names, German and English, as plain() writes them. No short forms (Mike, Steffi) and no everyday words (Will, Hope). */
const FIRST_NAMES: ReadonlySet<string> = new Set(('adam adrian alan albert alex alexander alexandra alice alina amanda amelie amy andre andrea andreas andrew angela anna anne anthony anton antonia arthur ashley astrid barbara '
  + 'beate benedikt benjamin bernd bernhard betty bianca birgit bjorn brandon brian brigitte bruno carina carl carla carlos carol carolin caroline catherine cecilia charles charlotte chloe christian christina christine '
  + 'christoph christopher claire clara clarissa claudia clemens cornelia daniel daniela david deborah dennis diana dieter dominik donald doris dorothea edward elena elias elisabeth elizabeth ella emil emilia emily emma '
  + 'eric erik erika eva evelyn fabian felix ferdinand finn fiona florian frank franz franziska frederik frieda friedrich gabriel gabriele george georg gerald gerhard gertrud gisela greta gregor gudrun gunter hanna '
  + 'hannah hannes hans harald harry heather heidi heike heinrich heinz helen helena helga helmut henry herbert hermann holger horst hugo ida ines ingrid irene isabel isabella isabelle jacob jakob james jan jana jane '
  + 'janet jasmin jason jeffrey jennifer jeremy jessica joachim joan johann johanna johannes john jonas jonathan jorg josef joseph joshua judith julia julian juliane julius jurgen justin karen karin karl karla '
  + 'katharina katherine kathrin katja kenneth kerstin kevin kilian klara klaus konrad kristina kurt lara larry laura lea lena leon leonard leonie lina linda lisa louis louisa louise lucas lucia ludwig luis luisa '
  + 'lukas magdalena manfred manuel manuela marcel marco marcus margaret maria marie marina mario marion markus marlene martin martina mary mathias matthew matthias maximilian melanie melissa mia michael michaela '
  + 'michelle mona monika moritz nadine nancy natalie nathan nicholas nicolas nicole niklas nina noah nora norbert olaf oliver olivia oscar oskar otto pamela patricia patrick paul paula pauline peter petra philip '
  + 'philipp pia rachel raimund rainer ralf raphael rebecca regina renate richard rita robert roland rolf roman ronald rosa rudolf ruth ryan sabine sabrina samantha samuel sandra sara sarah sebastian selina silke '
  + 'silvia simon simone sofia sonja sophia sophie stefan stefanie stella stephan stephanie stephen steven susan susanne svenja sylvia tanja theo theodor theresa thomas thorsten tim timothy tobias tom torsten '
  + 'ulrich ulrike ursula ute valentin valentina valerie vanessa vera verena veronika victoria viktor viktoria vincent virginia walter werner wilhelm william wolfgang yvonne zoe').split(' '));
/** Verbs of languages that put an ending on the name: "Zadzwoń do Daniela" is Daniel, "Call Daniela" is not. */
const BENDS = /^(za)?dzwo|^ara/;
/** What tells two names apart that begin alike: Paula is not Paul nor Andrea Andreas, though Tom is Thomas. */
const APART = /^(a|e|in|ina|ine|s)$/;

/**
 * Another person's name stands where `target` would be rung, and theirs nowhere: "Call Claire. There is no hurry." rang Clara, sure 0.83 and
 * 0.91 (27.12.2026). A word that is nobody's name goes on ringing ("Ruf klare an."), and so does theirs written otherwise ("Klara"), with an
 * ending ("Zadzwoń do Thomasa") or short ("Tom").
 */
export function otherName(target: CallTarget, text: string): boolean {
  const parts = pieces(text).map(plain), label = plain(target.name), like = label[0] ?? '';
  if (heardNames(parts.flat(), [target]).length) return false;
  return parts.some((said) => said.some((word, n) => {
    if (!FIRST_NAMES.has(word) || !rung(said, n, 1) || label.some((one) => soundOf(one) === soundOf(word))) return false;
    if (word.startsWith(like)) return APART.test(word.slice(like.length)) && !said.some((one) => BENDS.test(one));
    return !soundOf(like).startsWith(soundOf(word)) || (like.startsWith(word) && APART.test(like.slice(word.length)));
  }));
}

/** Our bent name with the order in it: "Hey, I'd called Claire." and "Hey, I ought to call Claire." were "Hey Autark, call Claire", "Herauttarkuf Klara an." was "Hey Autark, ruf Klara an" (28. and 30.12.2026). */
const BENT_CALL = /^\s*hey,?\s+i(?:['’]d| had| ought to| to)?\s+call(?:ed)?\s+(\p{L}+(?: \p{L}+)?)[.!,;]\s*(\S.*)$/isu;
const BENT_RUF = /^\s*(?:\p{L}+\s+){0,2}\p{L}{3,}[rk]uft?\s+(?:die |den |der )?(\p{L}+(?: \p{L}+)?)\s+an[.!,;]\s*(\S.*)$/isu;
/** What a call is about now, or that it can wait. "eit" and "eignet" are what became of "eilt". */
const SPEAKS_FOR_ORDER = /^\s*(?:it(?: i|['’])s about(?! to)|(?:there(?: i|['’])s )?no (?:hurry|rush)|es geht um|es (?:eilt|eit|eignet) nicht)(?!\p{L})/iu;

/**
 * Who to ask about where our name took the order with it. A tale goes on in the past ("It was about the offer.") or with them ("She is
 * waiting."); only what a call is about now, or that it can wait, speaks for an order. Only asked, never rung.
 */
export function bentOrder(text: string, all: readonly CallTarget[]): CallTarget[] {
  const [, name, rest] = BENT_CALL.exec(text) ?? BENT_RUF.exec(text) ?? [];
  if (!name || !pieces(rest).every((piece) => SPEAKS_FOR_ORDER.test(piece))) return [];
  const said = plain(name), heard = heardNames(said, all).filter((hit) => hit.from === 0 && hit.count === said.length).map((hit) => hit.target);
  return heard.length || said.length > 1 ? heard : nearNames(said, all);
}
