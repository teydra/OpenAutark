// A last check of the whole utterance against the proposed action. The closing reader may have seen only
// an order at the end; the ordinary reading may have kept only the first recipient. Neither gets to act
// on a fragment. These checks may keep the words or ask a question, never start a call or send a message.
// Owns: written quotations, repeated destinations and calls with something to say. Never: reads a model.

import type { SpokenAsk, SpokenCommand, SpokenJudged } from '../../shared/model/call-spoken.ts';
import type { CallTarget } from './auto-target.ts';
import { ask as askChoices, toOf } from './spoken-choices.ts';
import { heardNames, nearNames } from './spoken-names.ts';
import { NO, own, uncalled } from './spoken-whom.ts';
import { heldBack, otherAnswer, somebodyElse } from './spoken-whose.ts';
import { aside, asksToRing, calling, ended, FILLER, givenUp, later, NO_ABROAD, notRung, pieces, plain, reasonToCall, rung, saidFirst, saysSo, stops, tellsAt, tellsBehind, verb } from './spoken-words.ts';

/** Speech recognizers often give neither quotation marks nor a colon. Look for an introduction to
 * written words, not just "note": "Make a note. Call Thomas." can be a real order. */
function onPaper(words: readonly string[]): boolean {
  const line = words.join(' ');
  return /\b(?:note|card|sign|label|message|letter|text|screen|page|line) (?:read|reads|says|said|shows|showed) |\b(?:zettel|schild|karte|notiz|nachricht|brief|text|seite) (?:lautet|lautete|sagt|sagte|zeigt) /u.test(line)
    || /\b(?:line|sentence|word|instruction|phrase) (?:on|in|of|from) (?:the |my |that )?(?:note|card|sign|label|message|letter|screen|page) /u.test(line)
    || /\b(?:zettel|schild|karte|notiz|nachricht|brief|text|seite) (?:[\p{L}\p{N}]+ ){0,6}(?:stand|steht|lautet|lautete) |\b(?:stand|steht) (?:auf|in) (?:dem |der |diesem |dieser )?(?:zettel|schild|karte|notiz|nachricht|brief|text|seite) /u.test(line);
}

/** "Tell Thomas. No, tell Lara." Even when Lara is not a contact, Thomas has been withdrawn.
 * A name somewhere in the message body is not evidence that the new instruction named that person. */
const write = /^(tell|text|ask|inform|message|write|sag|sage|sagt|schreib|schreibe|frag|frage)$/;
function repeated(words: readonly string[], all: readonly CallTarget[]): number {
  const no = words.findLastIndex((word, i) => /^(no|nein|nee|ne)$/.test(word) && write.test(words[i + 1] ?? ''));
  if (no < 2) return -1;
  const first = words.slice(0, no).findLastIndex((word) => write.test(word));
  if (first < 0 || !heardNames(words.slice(first + 1, no), all).some((hit) => hit.from === 0 && hit.from + hit.count === no - first - 1)) return -1;
  return no;
}

/** When the corrected message itself quotes another correction, only look at the address before
 * the quote. With no such address, still check inside it so that it cannot redirect the message. */
function redirect(text: string, all: readonly CallTarget[]): number {
  const before = text.split(/["“„«»]/u, 1)[0];
  const lead = repeated(plain(before), all);
  return before === text || lead >= 0 ? lead : repeated(plain(text), all);
}

/** Behind "tell Clara" these mean the message that is there already: "that", "the same thing", "too", "right away", "Bescheid". */
const THE_OLD = /^(it|that|this|same|thing|message|text|about|too|also|as|well|of|right|away|immediately|soon|possible|asap|exactly|just|only|first|das|dies|diese|gleiche|selbe|dasselbe|nachricht|davon|daruber|bescheid|auch|statt|anstatt|stattdessen|sofort|gleich|schnell|genau|einfach|nur|zuerst|wie|lo|mismo|mensaje|tambien|favor|por|meme|chose|aussi|stessa|cosa|anche|invece)$/;
/** … and so do these: "what I just said", "a copy of that", "and nobody else", "instead of him". The last ones are only polite. */
const THANKS = 'thank you(?: very much)?|thanks(?: a lot)?|vielen dank|danke(?: schon| sehr)?|muchas gracias|gracias|merci(?: beaucoup)?|grazie(?: mille)?';
const THE_OLD_SAID = new RegExp(`(^| )(${[
  '(the )?(exact|very) same', 'this very message', '(what|as|like) i (just )?(said|told you|dictated)', '(the )?message (that )?i (just )?(said|dictated)', 'a copy', '(and )?(nobody|no one) else',
  '(instead of|not) (him|her|them)', '(das )?(was|wie) ich (gerade |eben |vorhin )?(gesagt|diktiert) (hab|habe)', '(und )?sonst niemand\\w*', '(nicht|statt) (ihm|ihr|ihnen)',
  'lo que acabo de decir', 'lo mismo que antes', 'en vez de', 'ce que je viens de dire', 'a la place', '(lui|elle) aussi', 'la', THANKS,
].join('|')})(?= |$)`, 'g');
/** Alone they may as well be the message: "Tell Clara thanks." */
const ONLY_THANKS = new RegExp(`^(${THANKS}) $`);
/** Beside whom these say nothing. Every other word does, however small: "Tell Clara call me", "Sag Clara ich warte". */
const TIES = /^(please|bitte|mal|doch|jetzt|now|then|dann|so|hey|autark|the|a|an|and|und|den|die|dem|der|to|zu|know|wissen|instead|lieber|rather)$/;
/** With one of these the words may still point at that message: never read as a new one alone. */
const POINTS = /^(same|exact|said|told|mentioned|dictated|copy|message|gesagt|diktiert|gleiche|selbe|dasselbe|nachricht|mism[oa]|mensaje|dicho|meme|mesm[oa]|stess[oa]|(het)?zelfde|samo)$/;
/** … and so do "what we talked about", "das von vorhin", "lo de ayer" – not behind "ask her". */
const WHAT_WAS = /^((just|exactly|only|genau|nur|einfach|que|precies) )?(what|was|wie|wat|lo que|lo de|ce que|ce dont|quello che|o que|das was|das von|that which) /;
const ASKS = /^(ask|frag|pregunt|demand|chied|pergunt|zapyt|spyt|vraag|sor$)/;
/** … and one of these ahead of her name: "send it to Clara". */
const IT = /^(it|that|this|es|das|dies|le|lo|het)$/;
/** "Clara, the one with the taxes", "Clara from accounting": who she is, not what she is to be told. One word more may be both: it is asked. */
const WHICH = /^((the )?(one|guy|man|woman) (with|who|from) |(der|die|den|dem) (mit|aus|von|vom) |(from|aus|von|vom) )((the|der|dem|den) )?\S+ $/;
/** … or perhaps who, where, when or how: "from the sales department", "die in der Buchhaltung arbeitet", "my sister", "tomorrow at nine". */
const WHO = /^(\d|(the )?(one|guy|man|woman) |(der|die|den|dem) (in|im|bei|am|mit|aus|von|vom) |(from|with|at|in|on|via|by|word|aus|von|vom|mit|im|bei|beim|am|um|auf|uber|per|del?|du|con|en|avec|chez) |(my|our|mein\w*|unser\w*|mi|ma|mon) \S+ $|(tomorrow|today|tonight|later|morgen|heute|spater)( at| um| morning| evening| fruh| abend)?( \S+)? $)/;
/** What begins so is said to her, however short: "to call me", "she can wait", "dass ich komme", "it's urgent". */
const SAYS = /^((not |never |nicht )?to \S|(dass|ob|que|che|ze|dat) \S|that \S+ \S|(i|we|he|she|they|ich|wir|er|sie) \S+ \S|(it|es|that|das) (s|is|ist|was|war) \S)/;
/** Taken back at the end, or not to be sent: "Wait a second.", "aber schick das noch nicht", "I mean Peter". Not "tell him to wait". */
const BACK = new RegExp(`(^| )((mean|meant|meine|meinte|instead|statt|anstatt|stattdessen) |(don t|dont|not|never|nicht|nie) (\\S+ ){0,3}(send|sent|post|(ab|weg|ver)?schick\\w*|(ab)?send\\w*) |(schick\\w*|sende?) (\\S+ ){0,3}nicht |(keep|behalt\\w*) (\\S+ ){0,3}(private|secret|yourself|geheim|dich) `
  + `|(?<!(^| )(to|will|can|should|must|ll|i|ich|we|wir|he|she|they|er|sie|bitte|please) )(wait|warte|hold on|hang on|halt|stopp?|moment|cancel|never mind) ((a|an|one|mal|kurz|bitte|please|second|sec|moment|minute|eine?n?|sekunde|halt|stopp?|that|it|das) )*$)`);
/** Behind "tell" they stand for somebody named before. */
const HIM = /^(him|her|them|ihm|ihn|ihr|ihnen|lui|leur|hem|haar|mu|jej|lhe)$/;
/** … and in these they are part of the word. */
const HIM_IN = /^(di(le|selo|gale|gli|glielo|lle)|(escribe|pregunta|avisa|manda|envia)le)$/;
const NOT = /^(not|don|t|never|nicht|nie|no|nein|pas|ne|non|nothing|nichts|nada|rien)$/;
/** What may stand ahead of a new order: "Yes, please tell …", "No, tell …". */
const LEADS = /^(yes|yeah|ja|oui|si|no|nein|nee|non|ah|ach|oh|well|also|actually|rather|lieber|sorry|konntest|puedes|peux|tu)$/;
/** "Tell him not", "don't you dare tell him". */
const TURNED_DOWN = /(^| )(don t|dont|do not|not|never|nicht|nie)( (ever|you|dare|please|bitte))*$/;
/** The orders whose take-backs are known here. A message in another language is asked before it goes. */
const KNOWN = /^(tell|ask|write|text|send|let|inform|remind|sag\w*|schreib\w*|frag\w*|schick\w*|sende|richte|ausrichten|bescheid|erinnere)$/;
/** Between the order and her name: "schreib an", "zeg tegen", "napisz do". */
const TOWARDS = /^(an|to|a|al|alla|ad|para|pour|do|tegen|aan|naar|for|fur)$/;
const NTH = /^(first|second|third|last|erste[nrs]?|zweite[nrs]?|dritte[nrs]?|letzte[nrs]?|primer[oa]?|segund[oa]|premiere?|deuxieme)$/;
/** Around a name alone: "Clara should get it", "das war für Clara", "I meant Clara" – not "Clara, I quit". */
const FOR = /^(should|sollte|soll|gets?|have|haben|kriegt|bekommt|goes|go|geht|gehen|better|besser|was|war|for|fur|s|is|ist|yes|yeah|ja|no|nein|one|ok|okay|t|actually)$/;
const I_MEAN = /(^| )((i|ich) (mean|meant|meine?|meinte|think|glaube|said|want|wanted|will|wollte)|(meine?|meinte|glaube|will|wollte) ich)(?= |$)/g;

/** What an answer to "Send it to Thomas?" says beside whom. `text` waits while it is asked, `among` are those "him" may mean.
 * `clean`: a new order and nothing else, `answer` is what it does – none: a wish of its own, read like any other. */
export interface News { text: string; among?: readonly CallTarget[]; clean?: true; answer?: SpokenCommand }

/** The words that do not mean the message that is there already. */
const beyond = (words: readonly string[]): string[] => words.join(' ').replace(THE_OLD_SAID, ' ').split(' ').filter((word) => word && !THE_OLD.test(word));
const without = (words: readonly string[], names: ReturnType<typeof heardNames>): string[] => words.filter((_, n) => !names.some((one) => n >= one.from && n < one.from + one.count));

const TOPIC = /^(about|regarding|wegen|uber|sobre)$/;
/** Somebody else is what it is about: "Tell Clara about Thomas." */
const aboutOne = (said: readonly string[], all: readonly CallTarget[]): boolean => said.some((word, n) => TOPIC.test(word) && (HIM.test(said[n + 1] ?? '') || heardNames(said.slice(n + 1), all).some((one) => !one.from)));

/** Whom an order to tell names, and where its words begin: "tell Clara …", "tell him …", "kannst du Clara sagen, …" – not "send it to Clara", nor "send it and" ahead of one.
 * `past`: somebody unknown stands ahead of her: "Tell Paul to call Clara." `it`: the message that is there is meant: "Send it to him." */
function told(said: readonly string[], all: readonly CallTarget[]): { from: number; body: number; verb: string; him?: true; it?: true; past?: true; target?: CallTarget } | undefined {
  for (let at = tellsAt(said), next = at; next >= 0; next = tellsAt(said.slice(at + 1)), at += next + 1) {
    const behind = said.slice(at + 1), verb = said[at], ahead = heardNames(said.slice(0, at), all).find((one) => one.from + one.count === at);
    if (ahead && /en$/.test(verb)) return { from: ahead.from, body: at + 1, verb, target: ahead.target };
    if (at && /en$/.test(verb) && HIM.test(said[at - 1])) return { from: at - 1, body: at + 1, verb, him: true };
    const it = Number(IT.test(behind[0] ?? '')), to = it + Number(TOWARDS.test(behind[it] ?? ''));
    if (HIM.test(behind[to] ?? '') || (behind[0] === 'sie' && verb.startsWith('frag'))) return { from: at, body: at + to + 2, verb, him: true, ...(it ? { it: true } : {}) };
    const hit = heardNames(behind, all).reduce<ReturnType<typeof heardNames>[number] | undefined>((best, one) => (!best || one.from < best.from || (one.from === best.from && one.count > best.count) ? one : best), undefined);
    const between = behind.slice(0, hit?.from ?? 0);
    if (hit && !between.some((word) => IT.test(word) || /^(que|dass|and|und)$/.test(word)) && tellsAt(between) < 0) {
      return { from: at, body: at + 1 + hit.from + hit.count, verb, target: hit.target, ...(own(beyond(between).filter((word) => !TOWARDS.test(word))) ? { past: true } : {}) };
    }
    if (HIM_IN.test(verb) && !IT.test(behind[0] ?? '')) return { from: at, body: at + 1, verb, him: true, ...(verb.endsWith('lo') ? { it: true } : {}) };
  }
  return undefined;
}

/** No order to tell, but a name or "the first one": with words of their own around it both are kept. "Clara, I'll be late." sent her the old message (28.12.2026). */
function besideName(said: readonly string[], all: readonly CallTarget[]): boolean {
  const names = heardNames(said, all), nth = said.findIndex((word) => NTH.test(word)), [from, to] = names.length ? [names[0].from, names[0].from + names[0].count] : [nth, nth + 1];
  const left = (words: readonly string[]) => beyond(without(words, heardNames(words, all)).join(' ').replace(I_MEAN, ' ').split(' '))
    .filter((word) => ![TIES, FOR, HIM, IT, NTH].some((known) => known.test(word)) && !(names.length > 1 && NOT.test(word)));
  if (from < 0) return own(beyond(said).filter((word) => tellsAt([word]) < 0)) > 1 && (tellsAt(said) >= 0 || said.includes('dass'));
  return own(left(said.slice(0, from)).filter((word) => tellsAt([word]) < 0)) > 1 || (left(said.slice(to)).length > 1 && !WHICH.test(`${said.slice(to).join(' ')} `));
}

/** "Send it to Thomas?" – "Tell Clara the tiles are here." says something new; the old message went to Clara under these words (27.12.2026).
 * The old one goes only when nothing at all is said beside whom, a new one only when it is a clean order: nobody else is named, nothing is
 * turned down, and nothing points at the old message. Everything between is asked, with both. Undefined: the words only say whom it is for. */
export function newMessage(text: string, about: string, target: CallTarget, among: readonly CallTarget[], all: readonly CallTarget[], locked: boolean): News | undefined {
  const said = plain(text), order = told(said, all), both = `${about} ${text}`;
  if (!order) return besideName(said, all) ? { text: both } : undefined;
  const ahead = said.slice(0, order.from), behind = said.slice(order.body), aus = order.verb === 'richte' ? behind.indexOf('aus') : -1, body = behind.filter((_, n) => n !== aus), line = `${body.join(' ')} `, others = heardNames(body, all);
  const words = without(body, others), left = beyond(words).filter((word) => !TIES.test(word) && !(others.length && NOT.test(word))), rest = own(left);
  const whose = order.him && (among.length !== 1 || among[0] !== target) ? { among } : {}; // nobody knows whom "him" means
  if (TURNED_DOWN.test(ahead.join(' '))) return { text: told(body, all) ? both : about, ...whose };
  if (!order.past && !ONLY_THANKS.test(line) && !aboutOne(body, all) && (!left.length || WHICH.test(line))) return whose.among && !heardNames(ahead, [target]).length ? { text: about, ...whose } : own(beyond(ahead).filter((word) => !LEADS.test(word) && !FOR.test(word))) > 1 ? { text: both } : undefined;
  const says = SAYS.test(line) || (rest === 1 && /^(i|ich) \S+ $/.test(line));
  if (order.past || order.it || (!says && (rest < 2 || WHO.test(line) || !KNOWN.test(order.verb))) || ahead.some((word) => IT.test(word)) || words.some((word) => POINTS.test(word)) || (WHAT_WAS.test(line) && !ASKS.test(order.verb))) return { text: both, ...whose };
  if (whose.among || others.length || body[0] === 's' || NOT.test(body[0] ?? '') || BACK.test(line) || !KNOWN.test(order.verb) || !ahead.every((word) => FILLER.has(word) || LEADS.test(word))) return { text, ...whose };
  if (!order.him) return { text, clean: true };
  return { text, clean: true, answer: locked ? askChoices('tell', [target], text) : { kind: 'note', text, to: toOf({ ...target, kind: 'chat' }) } }; // locked, a yes to these words has them judged first
}

/** … – "Call Clara about the tiles.": the order to ring her says more than whom. "Instead of Thomas" does not, nor does an order taken back ahead of it: "Call Thomas, cancel that, call Clara." */
export function moreOnCall(said: readonly string[], target: CallTarget, all: readonly CallTarget[]): boolean {
  const last = heardNames(said, [target]).at(-1), cut = last ? last.from + last.count : said.length;
  const count = (words: readonly string[]) => own(beyond(without(words, heardNames(words, all))));
  return aboutOne(said, all.filter((one) => one !== target)) || count(said.slice(cut)) > 0 || count(said.slice(0, cut)) > (said.some((word) => TOPIC.test(word)) ? 0 : 1);
}

/** "Call Clara tomorrow at nine." does not ring her now. */
export function callsLater(said: readonly string[], all: readonly CallTarget[]): boolean {
  return later(said) || heardNames(said, all).some((one) => later(said.slice(one.from + one.count)));
}

/** What a call is about: no message by itself. */
const WHAT_ABOUT = /^\s*(?:it(?: i|['’])s about(?! to)|es geht um)(?!\p{L})/iu;
/** "die Bank", "the garage", or "Bank anrufen" as on a list: a thing, no badly heard name (Bianca, George). "die klare", written small, may still be Clara. */
const THING = /^\s*\p{L}+\s+anrufen(?!\p{L})|\s(?:(?:the|a|das|eine?[nr]?)\s|(?:die|der|den|dem)\s+\p{Lu})/u;
/** Who is to be rung although a task, a note or a stop was read: the words begin with that order alone, and only asides follow. "Call Thomas. There is no hurry, it is about the offer."
 * became a silent note (28.12.2026). A list ("Call Thomas. Buy milk."), a time and "I will call Thomas." stay a task.
 * Read as a stop it takes a reason to call: "Nee, der wartet schon." asks, "Nee, der schläft schon." does not. For any other reading cancelled() below sees to that.
 * Read as a message, a bent wake name (`called`) may have taken the "call" with it: "Hey orr, Thomas. It is about the offer." says nothing to him.
 * A badly heard name asks as well: "Ruf klare an. Es eilt nicht." was for Clara.
 * It asks at an open look too: the phone posts a note after five quiet seconds without looking again, and a stop ends at once. */
export function rungFirst(text: string, all: readonly CallTarget[], { want, called }: { want: string; called?: string }): CallTarget[] {
  const [first = '', no = '', ...more] = pieces(text), but = /,\s*$/.test(no) && NO.test(plain(no).join(' ')), rest = but ? more : no ? [no, ...more] : [];
  if (want === 'stop' && !reasonToCall(rest[0])) return [];
  if (want === 'tell' && !(called && rest.length === 1 && WHAT_ABOUT.test(rest[0]))) return [];
  const said = plain(first), heard = heardNames(said, all), line = plain(text), odd = heard.length || THING.test(first) ? -1 : said.findIndex((word) => !FILLER.has(word) && !calling(word));
  const hits = odd < 0 ? heard : nearNames([said[odd]], all).map((target) => ({ target, from: odd, count: 1 })), [hit] = hits;
  if (!hit || !rest.length || !(want === 'tell' ? said.length === hit.count : rung(said, hit.from, hit.count))) return [];
  if (!said.every((word, n) => (n >= hit.from && n < hit.from + hit.count) || calling(word) || (FILLER.has(word) && word !== 'i' && word !== 'ich'))) return [];
  if (rest.some((piece, n) => (n === 0 || /[.!?…\n]\s*$/u.test(rest[n - 1])) && !aside(piece)) || line.some((_, n) => later(line.slice(n)))) return [];
  return hits.map((one) => one.target);
}

/** A longer name in the body must not hide a shorter, complete name at the start. */
function addressed(words: readonly string[], all: readonly CallTarget[]) {
  const start = words.slice(0, 8);
  const hits = all.flatMap((target) => heardNames(start, [target])).filter((hit) => hit.from === 0);
  const most = Math.max(0, ...hits.map((hit) => hit.full));
  return hits.filter((hit) => hit.full === most);
}

/** Strip the routing words from a corrected message, never from the body it quotes. Take the
 * original spelling, punctuation and numbers from the actual outbound text, not the normalized
 * words or the entire input (the end word and a closing instruction may already be gone). */
function payload(text: string, all: readonly CallTarget[], picked: boolean): string | undefined {
  const words = plain(text), no = redirect(text, all);
  if (no < 0) return undefined;
  const names = addressed(words.slice(no + 2), all);
  // A fresh answer can supply a name we did not know, e.g. "tell Lara that …" — "Clara".
  const count = names[0]?.count ?? (picked && /^(that|dass)$/.test(words[no + 3] ?? '') ? 1 : 0);
  if (!count || names.some((hit) => hit.count !== count)) return undefined;
  const tokens = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)];
  const end = tokens[no + 1 + count];
  if (!end || tokens.length !== words.length || !tokens[no + 2 + count]) return undefined;
  return text.slice(end.index + end[0].length).replace(/^[\s,.:;!?，。！？]+/u, '');
}

/** An explicit quote inside an already addressed message is content, never a new destination. */
function quoted(text: string, words: readonly string[], no: number, all: readonly CallTarget[]): CallTarget | undefined {
  const from = words.slice(0, no).findLastIndex((word) => write.test(word));
  const lead = words.slice(0, from), verb = lead.findIndex((word) => write.test(word));
  const before = text.split(/["“„«»]/u, 1)[0];
  if (verb < 0 || (plain(before).length > from && !lead.some((word) => /^(exactly|quote|verbatim|wortlich|genau|zitat)$/.test(word)))) return undefined;
  const outer = heardNames(lead.slice(verb + 1), all).filter((hit) => hit.from === 0);
  return outer.length === 1 ? outer[0].target : undefined;
}

/** Even without a full stop the person may have started again after giving up an order. */
function fresh(parts: readonly string[]): boolean {
  if (parts.slice(0, -1).some((piece) => givenUp(piece))) return true;
  const tail = plain(parts.at(-1) ?? '');
  for (let n = 2; parts.length > 1 && n < tail.length && n <= 6; n++) {
    if (givenUp(tail.slice(0, n).join(' ')) && !givenUp(tail.join(' '))) return true;
  }
  return false;
}

const DROP = '(?:never ?mind(?: it| that)?|(?:forget|scratch|skip|drop|cancel|leave)(?: about)? (?:it|that)|(?:cancel|forget) (?:the|this) (?:call|meeting)|cancel|stop|stopp|(?:don t|do not) (?:bother|do (?:it|that))|abbrechen|abbruch|lass (?:es|das|mal|gut sein)|vergiss (?:es|das)|(?:doch|lieber) nicht|(?<!(?:soll|mich|uns) )nicht anrufen|hat sich (?:schon )?erledigt|olvidal[oa]|dejal[oa]|cancela|laisse[sz]? tomber|oublie[sz]? (?:ca|cela)|annule[sz]?|annulla|lascia(?:mo)? (?:stare|perdere)|esquece|zostaw to|niewazne|nie dzwon|laat maar|vergeet het)';
/** "Call Thomas don't call him", "ruf ihn nicht an": them, or the name said before. "Don't call Clara" takes back no other call. */
const UNCALL = / (?:(?:don t|do not|never) (?:call|ring|phone|dial) (\S+)|ruf (\S+)(?: (?:bitte|doch|lieber|mal))? nicht an(?:rufen)?)(?= |$)/g;
const THEM = /^(him|her|them|it|that|ihn|sie|es|den|die)$/;
/** "Don't call him Tom." is about his name. */
const NAMING = /\bcall (?=(?:him|her|them|it|that) \p{Lu}[\p{L}\p{M}]*\s*(?:[.!?,;]|$))/gu;

/** "Tell him to cancel it", "say we have to cancel", "at the bus stop": what the call is about, not its end. Only these forms
 * count. "I want to cancel that", not told to anybody, still gives the call up, and so does "as soon as he can stop buy milk":
 * a wrong ring is worse than a draft too many. */
const MAY = '(?:should|must|can|could|will|would|may|might)';
const ON = '(?:off|out|and|or|because|by|for|if|when|until|before|after|as|at|on|in|with|now|today|tonight|tomorrow|again|please|next)';
const WHOSE = '(?:the|a|an|his|her|our|my|your|their|this|all|any|\\p{L}+ing)';
/** What somebody else is to end, and how the sentence goes on. In "cancel it buy milk" it does not. */
const END = `(?:(?:forget|scratch|skip|drop|cancel|stop|leave)(?: about)? (?:it|that)(?=$| ${ON}(?: |$)| (?:meeting|appointment|delivery|booking|trip)(?: |$))`
  + `|(?:cancel|forget) (?:the|this) (?:call|meeting)(?= |$)|(?:cancel|stop)(?=$| (?:${WHOSE}|${ON})(?: |$)))`;
const SOLL = '(?:soll|sollte|sollen|sollten|muss|mussen|kann|konnen|konnte|konnten|darf|durfen|will|wollen|mochte|mochten)';
const WHAT = ' (?:es|ihn|sie|(?:das|den|die|dem|unser\\p{L}*|sein\\p{L}*|ihr\\p{L}*|mein\\p{L}*)(?: (?!(?:machen|tun|holen|bringen|kaufen|bezahlen|schicken|sagen|lassen) )\\p{L}+)?)';
const ABOUT = new RegExp('(?<= |^)(?:' + [
  '(?:(?<!(?:^| )(?:as|when|whenever|once|if|until|while|because|where|than|what|that) )(?:he|she|they) ' + MAY + '|(?:him|her|them|not|wants|needs|has) to)(?: please| just)? ' + END,
  '(?:tell|ask|say)(?: him| her| them)?(?: that| if| whether)? (?:i|we|he|she|they) (?:' + MAY + '|(?:want|need|have|had|wants|needs|has) to) ' + END,
  '(?:call|ring|phone) \\S+(?: (?!(?:i|we|you|want|like|need|have|going|got|try|told) )\\S+)? to ' + END + '(?= \\S)',
  '(?:(?:' + MAY + '|does|did) not|cannot|(?:won|doesn|didn|can|couldn|wouldn|shouldn) t) ' + END,
  '(?:(?:the|a)(?: next| last)?|(?:at|to|from|near|by) (?:the|a) (?:bus|tram|train)) (?:stop|cancel)(?= |$)',
  '(?:(?<!(?:^| )(?:sobald|wenn|falls|bis|solange|wie|weil|was|wo) )(?:er|sie)|(?:sag|sage|frag|frage) (?:ihm|ihr|ihnen) (?:ich|wir)) ' + SOLL + '(?:' + WHAT + ' abbrechen(?= |$)| abbrechen$|(?: (?:es|ihn|sie|das))? (?:doch|lieber) nicht(?= \\p{L}))',
  '(?:dass|ob) (?:ich|wir|er|sie)(?:' + WHAT + ')? abbrechen(?= ' + SOLL + '(?: |$))',
  '(?:ich komme|wir kommen)(?: \\p{L}+)? (?:doch|lieber) nicht(?= |$)',
].join('|') + ')', 'gu');
/** Where ABOUT may not reach across: the end of a sentence, and a pause right before the withdrawal ("he should, cancel that"). */
const APART = new RegExp('[.!?…;:\\n]+|,(?=\\s*' + DROP + ')', 'iu');

/** The recognizer can omit every pause. A new task after "cancel that" does not
 * revive a call. Match the last withdrawal, not the first of several corrections. */
function cancellation(text: string) {
  const line = plain(text).join(' ');
  // Every word keeps its place.
  const masked = text.split(APART).map((part) => plain(part).join(' ')).filter(Boolean)
    .map((part) => part.replace(ABOUT, (about) => about.replace(/\S/g, '-'))).join(' ');
  const uncalled = [...plain(text.replace(NAMING, 'name ')).join(' ').matchAll(UNCALL)].filter((hit) => THEM.test(hit[1] ?? hit[2]) || line.slice(0, hit.index).split(' ').includes(hit[1] ?? hit[2]));
  const last = [...masked.matchAll(new RegExp(' ' + DROP + '(?= |$)', 'g')), ...uncalled].sort((a, b) => a.index - b.index).at(-1);
  if (!last) return;
  const before = line.slice(0, last.index).split(' ');
  if (!asksToRing(before)) return;
  const end = last.index + last[0].length;
  return { before, prefix: line.slice(0, end), after: end === line.length ? [] : line.slice(end + 1).split(' ') };
}
/** A renewal must name the proposed chat itself with the right verb. A bare mention
 * or a request to join an existing meeting must not start a new call. */
function direct(words: readonly string[], all: readonly CallTarget[], action?: 'call' | 'join', id?: string): boolean {
  return heardNames(words, all).some((hit) => {
    const order = verb(words.slice(0, hit.from));
    return order && (!action || order.kind === action) && (!id || hit.target.id === id)
      && words.every((word, i) => FILLER.has(word) || (i >= hit.from && i < hit.from + hit.count));
  });
}

/** Tasks can hand a cancelled call to a helper. Check the actual outgoing words, also
 * when recognition ran the cancellation into the call or the next request. */
function withdrawnCall(text: string, needMore = false): boolean {
  const parts = pieces(text);
  const from = parts.findIndex((piece) => {
    const words = plain(piece);
    return asksToRing(words) || verb(words)?.kind === 'join';
  });
  if (from < 0) return false;
  const order = parts.slice(from);
  if (!needMore && fresh(order)) return true;
  if (order.slice(1).some((piece, i) => (!needMore || i < order.length - 2)
    && (givenUp(piece) || /^(no|nein|nee)$/.test(plain(piece).join(' '))))) return true;
  const drop = cancellation(text);
  return !!drop && (!needMore || drop.after.length > 0);
}

/** A report may itself contain a full command. Even a plain note goes to a task router on
 * some phones. Keep the whole quote in the draft instead, across a pause or without one. */
export function reported(text: string): boolean {
  const parts = pieces(text);
  return parts.some((piece, i) => {
    const words = plain(piece);
    // The start of "Ruf ... an" is sometimes cut off at a pause.
    if (words[0] === 'uf' && words.includes('an')) words[0] = 'ruf';
    return saidFirst(words) || (i > 0 && saysSo(parts[i - 1]) && (words.some(calling) || tellsAt(words) >= 0));
  });
}

interface Turn {
  asked?: SpokenAsk;
  words: string;
  amid?: boolean;
  places?: boolean;
  closingOnly?: boolean;
  locked?: boolean;
  final?: boolean;
}

/** A cancelled call is never asked about, also not by the fallback below. Only a question
 * carries a name and a topic into the next turn, so "yes" or "Thomas" finds nothing to pick up. */
export function inContext(input: Turn, all: readonly CallTarget[], command: SpokenJudged): SpokenJudged {
  const result = checked(input, all, command);
  if (result.kind !== 'ask' || !cancelled(input.words, all)) return result;
  return input.final || input.closingOnly ? { kind: 'request', text: input.words } : { kind: 'more' };
}

/** Unlike a plain refusal, "No, wait, Anna" can require a question about two
 * Annas. Leave a bare "no," introducing a correction to the name reader. */
function cancelled(text: string, all: readonly CallTarget[]): boolean {
  if (cancellation(text)) return true;
  const parts = pieces(text);
  const from = parts.findIndex((part) => asksToRing(plain(part)));
  return from >= 0 && parts.slice(from + 1).some((part, i, tail) => {
    const words = plain(part);
    if (words.length === 1 && (NO_ABROAD.test(words[0]) || /^(no|nein|nee)$/.test(words[0]))) {
      if (/\?\s*$/.test(part)) return false;
      if (!/,\s*$/.test(part)) return true;
      // "No, Maier" can be a correction, "No, buy milk" is a separate request, and "Nee, der wartet schon." is a reason to call.
      const next = plain(tail[i + 1] ?? '');
      return next.length > 1 && !reasonToCall(tail[i + 1]) && !/^(wait|way|warte)$/.test(next[0]) && !heardNames(next, all).length && !asksToRing(next);
    }
    return givenUp(part, words) || notRung(part) || /^(no let it be|no gracias)$/.test(words.join(' '));
  });
}

/** All three ways out (ordinary, end word, closing order) must agree with the context. */
function checked(input: Turn, all: readonly CallTarget[], command: SpokenJudged): SpokenJudged {
  const text = input.words;
  if (command.meant && command.meant !== 'yes') return command;
  if (command.kind === 'stop') {
    // "Sag Clara, der Schlüssel liegt draußen, aber schick es noch nicht ab" was taken for a stop, and the words were gone: they wait.
    if (!asksToRing(plain(text)) && heldBack(text, undefined, false)) return input.final || input.closingOnly ? { kind: 'request', text: [input.asked?.text, text].filter(Boolean).join(' ') } : { kind: 'more' };
    // The model stopped at "Never mind" and discarded "Buy milk." Keep both as a draft.
    return command.text === undefined && !stops(text) && (fresh(pieces(text)) || withdrawnCall(text, true)) ? { kind: 'stop', text } : command;
  }
  if (command.kind === 'request' || (command.kind === 'more' && !command.done)) return command;
  const rest: SpokenJudged = input.final || input.closingOnly ? { kind: 'request', text } : { kind: 'more' };
  const words = plain(text);
  // Joining is just as audible as calling. A separate fresh order after the report still counts.
  if ((command.kind === 'join' || command.kind === 'call') && reported(text)) {
    const target = all.find((one) => one.id === command.conversationId);
    if (!target || uncalled(target, all, text)) return rest;
  }
  if (command.kind === 'call' || command.kind === 'join') {
    // "Never mind the time" and "lass es klingeln" modify the call, not cancel it.
    const modifier = /(?:\bnever\s*mind\s+(?:the|my|your|his|her)\s+[\p{L}\p{N}]+|\blass es klingeln)[.!?]*\s*$/iu;
    const drop = cancellation(text.replace(modifier, ''));
    if (drop) {
      if (/["“”„«»’']/u.test(text) || !direct(drop.before, all)
        || !direct(drop.after, all, command.kind, command.conversationId)) return rest;
      // Only remove this exact withdrawn order. An answer can carry an unrelated
      // earlier draft, even one quoting a cancelled call.
      if (command.text && command.text !== input.asked?.text) {
        if (plain(command.text).join(' ') !== drop.prefix) return rest;
        const { text: _old, ...renewed } = command;
        return renewed;
      }
    }
  }
  const sending = command.kind === 'note' || command.kind === 'send' || (command.kind === 'more' && command.done);
  // The explicit end word still sends the whole dictation to the selected destination. It
  // does not pick a person named inside the quote, nor can a quiet timeout stand in for it.
  const explicit = command.kind === 'send' && !command.to && ended(text, all.map((one) => one.name)) === command.text;
  // A confirmed "send it" cuts its order off the end. Automatic notes retain the whole
  // tail, even when the wake name at the start was cut. A reply can carry a prior draft.
  const automatic = sending && !explicit && !command.closing && !('tasks' in command && command.tasks)
    && !(command.kind === 'send' && command.to && command.text === input.asked?.text) && text.trimEnd().endsWith(command.text);
  if (onPaper(words) || (sending && !explicit && reported(text)) || (automatic && withdrawnCall(command.text))) {
    // "Tell Hanna the note says buy milk." The recipient of this message came before the quotation.
    const to = (command.kind === 'note' || command.kind === 'send') && command.to;
    if (!to || !write.test(words[0]) || !heardNames(words.slice(1), all).some((hit) => hit.from === 0 && hit.target.id === to.id)) return rest;
  }
  const ask = input.places && !input.amid && !input.closingOnly;
  const prior = input.asked;
  // An order or an answer for "Clara's brother" is not one for Clara, and "but not yet" leaves it a draft.
  const ring = command.kind === 'call' || command.kind === 'join', doubt = !prior && command.kind === 'ask' && command.action === 'tell' && command.among.length === 1;
  const id = ring ? command.conversationId : doubt ? command.among[0].conversationId : sending && command.to?.kind === 'chat' ? command.to.id : undefined;
  const whom = all.find((one) => one.id === id), held = whom && heldBack(text, whom, ring);
  if (whom && (held || (prior ? otherAnswer : somebodyElse)(text, whom, all, ring))) {
    const action = ring ? command.kind : 'tell', kept = prior?.text && !(sending && command.text !== prior.text) ? `${prior.text} ${text}` : text; // a message of its own leaves the old one out
    const again = prior?.action === action && prior.among.length === 1 && prior.among[0] === whom.id; // "Call Clara?" – "Clara's brother.": not asked twice
    if (held !== 'yes' && ask && !again) return { ...askChoices(action, [whom], kept), ...(prior ? { byModel: true } : {}) };
    return rest.kind === 'request' ? { ...rest, text: kept } : rest;
  }
  const corrected = (original?: string): SpokenJudged => {
    if (!sending || command.to?.kind !== 'chat') return rest;
    const body = payload(command.text, all, !!original);
    if (!body) return original ? { kind: 'request', text: original } : rest;
    // A locked phone would redirect a message for an outside person to the team without its address.
    return { ...command, text: body, ...(input.locked && command.to.people ? { hold: true } : {}) };
  };
  if (prior?.action === 'tell' && prior.text && redirect(prior.text, all) >= 0) {
    // For "send to whom?" a bare yes gives no name. A model guess must not restore the old one.
    const id = command.kind === 'call' || command.kind === 'join' ? command.conversationId
      : 'to' in command ? command.to?.id : undefined;
    if (!prior.among.length && (!id || !heardNames(words, all).some((hit) => hit.target.id === id))) return { kind: 'ask', action: 'tell', text: prior.text, among: [] };
    if (sending && command.text === prior.text) return corrected(prior.text);
  }
  const no = redirect(text, all);
  if (no >= 0) {
    const outer = quoted(text, words, no, all);
    if (outer) return sending && command.to?.kind === 'chat' && command.to.id === outer.id ? command : rest;
    const next = addressed(words.slice(no + 2), all);
    if (next.length === 1 && sending && command.to?.kind === 'chat' && command.to.id === next[0].target.id) return corrected();
    return ask ? { kind: 'ask', action: 'tell', among: [], text } : rest;
  }
  // "Ruf Thomas an und sag …": the first verb can be fused to the wake name and lost. The
  // second verb tells us what to say on the call, not that a message should go to Thomas.
  // "Er ruft Thomas an und sagt …", read as a note, is told and asks for nothing.
  const told = command.kind === 'note' && !command.to;
  const an = words.findIndex((word, n) => word === 'and' ? /^(say|tell|ask|explain|mention)$/.test(words[n + 1] ?? '')
    : word === 'an' && words[n + 1] === 'und' && tellsBehind(words.slice(n + 2, n + 4).filter((next) => !told || next !== 'sagt')));
  if (an < 1) return command;
  let last = an;
  while (last > 0 && an - last < 3 && /^(please|now|bitte|mal|jetzt|doch|gleich|sofort|kurz)$/.test(words[last - 1])) last--;
  const hits = heardNames(words.slice(0, last), all).filter((hit) => hit.from + hit.count === last);
  if (!hits.length || (words[an] === 'and' && !hits.some((hit) => words.slice(0, hit.from).some(calling)))) return command;
  if (command.kind === 'call' || command.kind === 'join') {
    // Do not reinterpret a separate, later order ('Call Hanna and tell her ... Call Thomas.').
    if (words.slice(an + 2).some(calling) || hits.some((hit) => hit.target.id === command.conversationId && words.slice(0, hit.from).some(calling))) return command;
  }
  if (command.kind === 'ask' && command.action === 'call' && command.text) return command;
  if (!ask) return rest;
  return askChoices('call', hits.map(({ target }) => target), text);
}
