// "Call Clara's brother." rang Clara, and "Tell Clara the key is outside, but don't send it yet." was sent (28.12.2026).
// Owns: a known name that stands for somebody else in an order or an answer, and an order that holds itself back at its end.
// Never: finds out who is meant instead, rings or sends. The caller asks, or keeps the words.

import type { CallTarget } from './auto-target.ts';
import { heardNames } from './spoken-names.ts';
import { NO, own } from './spoken-whom.ts';
import { calling, FILLER, later, pieces, plain, soundOf, tellsAt, tellsBehind } from './spoken-words.ts';

/** People and places one has: "Clara's brother", "Thomas Frau", "the office of Clara". Other words count only right behind the order. */
const KIN = new RegExp(`^(${[
  '(step|grand|half)?(brother|sister|mother|father|parents?|son|daughter|child(ren)?)', '(grand)?(mum|mom|dad|kids?)', 'wife', 'husband', 'family', '(boy|girl)?friend', 'partner', 'fiancee?', 'cousin', 'uncle', 'aunt', 'nephew', 'niece',
  'neighbou?r', 'boss', 'assistant', 'secretary', 'colleague', 'doctor', 'lawyer', 'office', 'company',
  '(stief|halb|gross)?(bruder|schwester|mutter|vater|eltern|sohn|tochter)', 'mama', 'papa', 'oma', 'opa', '(ehe)?(frau|mann)', 'kind(er)?', 'familie', 'freund(in)?', 'partnerin', 'verlobte[rn]?', 'cousine', 'onkel', 'tante', 'neffe', 'nichte',
  'nachbar(in)?', 'chef(in)?', 'assistent(in)?', 'sekretarin', 'kolleg(e|in)', 'arzt', 'arztin', 'anwalt', 'anwaltin', 'buro', 'firma',
].join('|')})(s|n|en|es)?$`);
/** … and these are still her: "Clara's phone", "die Nummer von Clara". */
const STILL_HER = /^(\w*(phone|handy|telefon|numbers?|nummer)|mobile|cell|landline|line|home|chat|festnetz|mobil|zuhause|daheim|privat)$/;
const OF = /^(von|vom|of|de|del|di|van|od)$/;
const HIS = /^(seine?[nrm]?|ihre?[nrm]?|his|her)$/;
const TOPIC = /^(about|regarding|wegen|uber|because|for|fur|sobre)$/;
/** Between the order and whom it is for: "write to", "ruf meinen", "appelle le". */
const TOWARDS = /^(to|an|a|al|au|para|pour|do|tegen|le|la|il|el|lo|o|mon|ma|mi|mio|my|our|mein\w*|unser\w*)$/;
/** Behind a surname the message begins: "Tell Clara Smith the tiles are here.", "Let Clara Smith know …". In "Tell Clara Smith is ill." the name is part of it. */
const BEGINS = /^(know|wissen|the|that|to|i|we|he|she|they|it|there|about|if|when|my|our|your|a|an|please|dass|ob|die|der|das|den|dem|ich|wir|er|sie|es|mein\w*|unser\w*|dein\w*|wegen|bitte|que|che)$/;
/** With a capital, and still no surname: "Sag Clara Danke, dass …", "Tell Clara Monday the …". */
const NO_SURNAME = /^(danke|thanks|thank|hallo|hello|hi|servus|sorry|entschuldigung|gluckwunsch|gratulation|happy|folgendes|\w*(day|tag|mittwoch|week|woche))$/;

/** An order stands right ahead of this word: "ruf den …", "tell …", "write to …". */
function ordered(said: readonly string[], at: number): boolean {
  let n = at - 1;
  while (n >= 0 && !calling(said[n]) && tellsAt([said[n]]) < 0 && (FILLER.has(said[n]) || TOWARDS.test(said[n]) || NO.test(said[n]))) n--;
  return n >= 0 && (calling(said[n]) || tellsAt([said[n]]) >= 0);
}

/** Where the "of" ahead of a name stands: "den Bruder von (der) Clara", or -1. */
function ofAt(said: readonly string[], from: number): number {
  const at = from - (/^(der|dem|the|la)$/.test(said[from - 1] ?? '') ? 2 : 1);
  return OF.test(said[at] ?? '') ? at : -1;
}

/** Where the last order names her: "Call Clara's brother. No, call Clara." is for her, and so is "Tell Clara I met Clara's brother." */
function placeOf(said: readonly string[], target: CallTarget): { from: number; to: number } | undefined {
  let place: { from: number; to: number } | undefined, sure = false;
  for (let at = 0; at < said.length;) {
    const rest = said.slice(at), hit = heardNames(rest, [target])[0] ?? heardNames(rest.map((word) => word.replace(/(?<=..)s$/, '')), [target])[0];
    if (!hit) break;
    const from = at + hit.from, of = ofAt(said, from), order = ordered(said, from) || (of > 0 && ordered(said, of - 1));
    at = from + hit.count;
    if (order || !sure) place = { from, to: at };
    sure ||= order;
  }
  return place;
}

/** Her name is there, but the order is for somebody else: "Clara's brother", "der Bruder von Clara", "Clara Smith". `alone`: the words may only say whom, so a surname needs no message behind it. */
export function somebodyElse(text: string, target: CallTarget, all: readonly CallTarget[], ring: boolean, alone = false): boolean {
  const said = plain(text), place = placeOf(said, target);
  if (!place) return false;
  const { from, to } = place, name = said[to - 1], next = said[to] ?? '', behind = said[to + 1] ?? '';
  const spelled = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)], word = spelled[to], known = spelled.length === said.length;
  // "Call Thomas. Family is here.": a mark behind the name ends it
  const between = known && word ? text.slice(spelled[to - 1].index + spelled[to - 1][0].length, word.index) : '', ends = /[.,;:!?\n]/.test(between);
  // "Clara's brother", "Claras Bruder", "Thomas Frau" – not "Clara's sick, call her."
  const genitive = next === 's' || (name.endsWith('s') && !plain(target.name).some((word) => word.endsWith('s') && soundOf(word) === soundOf(name)));
  const whose = next === 's' ? behind : next;
  if (!ends && KIN.test(whose) && (genitive || ring || /[sxz]$/.test(name))) return true;
  const at = to + (next === 's' ? 1 : 0), hers = said.slice(at, at + 3).some((word) => STILL_HER.test(word));
  if (!ends && genitive && own([whose]) && !hers && !TOPIC.test(whose) && ordered(said, from)) return true;
  // "Ruf Thomas seine Frau an" – "Tell Clara her brother called" is a message for her
  if (!ends && HIS.test(next) && KIN.test(behind) && (ring || /^(dass|ob|that)$/.test(said[to + 2] ?? ''))) return true;
  // "den Bruder von (der) Clara"
  const of = ofAt(said, from), one = said[of - 1] ?? '';
  if (one && (KIN.test(one) || (!STILL_HER.test(one) && ordered(said, of - 1)))) return true;
  // "Clara Smith": written with a capital, and nothing but a blank between
  if (!known || !word || !/^\p{Lu}/u.test(word[0]) || between.trim()) return false;
  if (!own([next]) || tellsAt([next]) >= 0 || STILL_HER.test(next) || NO_SURNAME.test(next) || later(said.slice(to)) || (!ring && heardNames([next], all).length)) return false;
  return ring ? said.slice(0, from).some(calling) || calling(behind) : tellsAt([behind]) >= 0 || BEGINS.test(behind) || (alone && !behind);
}

/** "Send it to whom?" – "Clara's landlord.", "No, to Clara Smith.": an answer needs no order of its own. A yes to her may say her surname, too. */
export function otherAnswer(text: string, target: CallTarget, all: readonly CallTarget[], ring: boolean): boolean {
  const said = plain(text), yes = /^(yes|yeah|yep|ja|ok|okay|oui|si)$/.test(said[0] ?? '');
  return somebodyElse(yes || said.some(calling) ? text : `${ring ? 'Call' : 'Tell'} ${text}`, target, all, ring, !yes);
}

const BUT = '(but|aber|no|nein|nee|and|und|actually) ';
const CLEARLY = /^(but|aber|no|nein|nee|actually) /;
/** What she is asked to do may end like an order to me: "Sag Clara, sie soll es unterschreiben, aber nicht abschicken." */
const SHOULD = /(^| )(to|should|must|soll\w*|muss\w*|darf\w*) /;
const SMALL = '((please|bitte|just|erst|doch|noch|jetzt|heute|es|das|die nachricht|ihm|ihr) )*';
const UNSENT = `${SMALL}((don t|dont|do not|not|never) (send|post|submit)( (it|that|this|him|her|them))?|(schick\\w*|sende?) ${SMALL}nicht( ab| weg| los| raus)?|nicht (ab|weg|ver)?(schicken|senden))( (yet|now|today|out|off|please|noch|jetzt|bitte))*$`;
const UNRUNG = `${SMALL}(not (just )?(yet|now|today|right now)|(noch|jetzt|heute) nicht( jetzt| heute| gleich| sofort)?|nicht (jetzt|heute|gleich|sofort))$`;
/** Still thinking: "Tell Clara the key is outside. Wait a second." */
const WAIT = /^(no |nein )?(wait|hold on|warte|moment)( (mal|kurz|noch|bitte|please|a|one|einen|eine|ne|second|sec|minute|moment|sekunde))*$/;
const [SEND_LATER, RING_LATER] = [UNSENT, UNRUNG].map((words) => ({ tail: new RegExp(`(^| )${BUT}${words}`), alone: new RegExp(`^(${BUT})?${words}`) }));

/** "…, but don't send it yet", "aber noch nicht jetzt" at the very end; "Ruf Clara an und sag ihr, ich komme, aber nicht heute" is no such thing. 'maybe': what she is to be told can sound the same, "Tell Clara the parcel is wrong, don't send it." Without a target: whoever it is for. */
export function heldBack(text: string, target: CallTarget | undefined, ring: boolean): 'yes' | 'maybe' | undefined {
  const line = plain(text).join(' '), place = target && placeOf(line.split(' '), target), { tail, alone } = ring ? RING_LATER : SEND_LATER;
  const parts = pieces(text), last = plain(parts.at(-1) ?? '').join(' ');
  const waits = WAIT.test(last), at = tail.exec(line)?.index ?? (waits || alone.test(last) ? line.length - last.length : -1);
  if (at < 0) return;
  const told = line.slice(0, at).split(' ').filter(Boolean).slice(place?.to ?? 0);
  // "Ruf Thomas an. Nun klappt es, warte." still rings him: there it is no sentence of its own
  if (ring) return (waits ? !own(told) || /[.!?]\s*$/.test(parts.at(-2) ?? '') : !tellsBehind(told)) ? 'yes' : undefined;
  if (!own(told)) return;
  return waits || (CLEARLY.test(line.slice(at).trim()) && !SHOULD.test(told.join(' ') + ' ')) ? 'yes' : 'maybe';
}
