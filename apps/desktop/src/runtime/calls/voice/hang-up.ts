// How the live voice leaves or asks the host to end a meeting. GPT-Live over the plan has no function tools; every engine
// uses its own finished words (live/voice-context.ts). A request goes straight to the host check, never through a goodbye.
// The model decides, from the whole talk, whether it was asked to or said goodbye to; nothing here reads the person's words for a wish (only whether they asked something, asked it to wait, or said goodbye back).
// Once the sentence is said, what follows it in that answer only matters when it takes the sentence back, asks something, or may be
// meant for somebody who spoke into it: no list of goodbyes is ever complete. An answer without the sentence is read strictly.
// Then the goodbye is heard to its end (a WebRTC voice's turn is over about a second after its last sound; a socket voice's sound is
// counted, for it comes faster than it plays), and whoever speaks into it is let finish: an answer that is not a goodbye keeps the call.
// Their words are written down 0.7 to 3 s after they begin, so just before the line closes their sound counts too: where the engine passes it on (mic), and where their device says it (loud).
// In a meeting, a speaker's explicit Leave takes effect after its playback even while the others go on talking.
// Owns: recognising the two actions and when to signal them. Never: what then ends (voice-calls.ts), the rule text (voice-context.ts).

import type { LiveVoiceEvents, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { Timers } from '../../flow/timers.ts';
import { justLoud, withLevel } from './mic-level.ts';
import type { Held } from './voice-held.ts';

/** After the voice's turn and its counted sound: what the way to the person's speaker may still take. */
export const PLAYED_MS = 700;
/** Somebody said something into the goodbye: the voice has this long to begin an answer. */
export const ANSWER_MS = 3_000;
/** Somebody began to speak and no word of it is written yet (a socket voice writes it only at the end). */
export const TALK_MS = 10_000;
/** Somebody was loud just before the line closes: so long may their first word still take (156 spoken lines in test calls: 97 % within 2.5 s after they began, the last one after 3.18 s). */
export const WORDS_MS = 3_200;
/** PCM16 mono at 24 kHz. */
const BYTES_PER_MS = 48;

const HANG_UP = /(?:^|[^\p{L}])(?:ich leg(?:e)?(?: (?:dann|also|mal))? (?:jetzt|nun)(?: (?:dann|mal))? auf|(?:dann )?leg(?:e)? ich (?:jetzt|nun)(?: (?:dann|mal))? auf|(?:i'm|i am) (?:going to hang|gonna hang|hanging) up now|i(?:'ll| will) hang up now)(?![\p{L}'])/gu;
/** Said about hanging up, not as it: a condition or a quote anywhere in its sentence … */
const ABOUT = /(?:^|[^\p{L}])(?:wenn|falls|sobald|bevor|nachdem|bis du|bis sie|außer (?:du|dir|sie|ihnen|ihr|es|jemand)|es sei denn|ob|sag|sage|sagst|sagt|sagte|sagen|satz|if|when|once|before|after|until|unless|whether|say|says|said|saying|sentence|words?)(?!\p{L})/u;
/** … or a denial in its own clause. "Kein Problem, …" and "Das ist noch nicht fertig, …" before it are none. */
const DENIED = /(?:^|[^\p{L}])(?:dass|nicht|nie|kein|keine|that|not|never|\p{L}+n't)(?!\p{L})(?:(?! (?:und|and) )[^,;:–—])*$/u;
/** "Dann sage ich mal tschüss, …" is a goodbye, no quote. */
const SAYS_BYE = /(?:^|[^\p{L}])(?:sage?|say)(?: (?:ich|mal|dann|also|jetzt|schon|einfach|i))* (?:tschüss|tschüß|danke|auf wieder\p{L}+|goodbye|bye)(?!\p{L})/gu;
const QUOTE_BEFORE = /["“”„«»‚‘:]\s*$/u;
const QUOTE_AFTER = /^\s*[.!]?["“”»«]/u;

/** Where a clause ends. */
const CLAUSE = /[^\p{L}\p{N}'\s]+|\s(?=(?:und|and)\s)/u;
/** What may stand before it. No word may be read in two ways here ("sehr" alone, and as a free start of "sehr lieb von dir"): each repeat would double the time. */
const LEAD = String.raw`^(?:(?:und|dann|also|ja|nein|na|oh|ach|gut|okay|ok|klar|danke|sehr|gerne?|super|perfekt|(?:das ist (?:(?:sehr|so) )?)?(?:lieb|nett) von (?:dir|euch|ihnen)|alles (?:klar|gut)|kein problem|no problem|and|so|then|well|yes|no|sure|great|alright|thanks|(?:that's (?:(?:very|so) )?|very )?(?:kind|sweet|nice) of you) )*`;
const DAY = 'montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag|monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const WHEN = `(?:dann|dahin|später|bald|gleich|nachher|morgen|übermorgen|demnächst|heute abend|nächste woche|nächstes (?:mal|jahr)|zum nächsten mal|die tage|nach (?:den feiertagen|weihnachten)|then|tomorrow|next (?:time|week|year)|(?:(?:nächsten|kommenden|next) )?(?:${DAY}))`;
const WHERE = String.raw`(?: (?:dann|wieder|früh|mittag|abend|vormittag|nachmittag|um (?:halb |viertel (?:vor|nach) )?[\p{L}\p{N}]+(?: uhr)?|im \p{L}+|in der \p{L}+|euch|allen|zusammen|allerseits|then|morning|evening|at [\p{L}\p{N}]+))*$`;
const FAREWELL = String.raw`(?:tschüss|tschüß|tschüssi|tschö|tschau|ciao|servus|baba|pfiat di|auf wiederhören|auf wiedersehen|auf bald|gute nacht|schlaft? (?:(?:du|ihr) )?(?:auch )?(?:gut|schön)|schlafen sie (?:auch )?gut|träumt? (?:auch )?(?:schön|süß|was schönes)|bye|goodbye|good night|sleep well|sweet dreams|see you|catch you later|(?:talk|speak) (?:to you )?(?:soon|later|tomorrow)|take care(?! (?:of|to|that)))(?!\p{L})`;
/** "Danke, dir auch!", "Das wünsche ich dir auch!" */
const SAME = '(?:(?:(?:das )?wünschen? (?:ich|wir) )?(?:dir|euch|ihnen) (?:auch|ebenso|ebenfalls)|gleichfalls|ebenfalls|you too|(?:the )?same to you|(?:i |we )?wish you the same|likewise)';
const WISHING = '(?:(?:ich|wir|wünschen?|hab|habt|haben|sie|dir|euch|ihnen|auch|ebenfalls|noch|schon|mal|richtig|ganz|ein(?:en?)?|i|we|wish|you|have|a) )*';
const KEEP_IN_TOUCH = '(?:meld(?:e|et)? (?:dich|euch)|melden sie sich)';
/** "Meld dich einfach!" – "Meld dich bei Ben." sends somebody somewhere. */
const ANY_TIME = '(?: (?:dann|einfach|gerne?|ruhig|jederzeit|mal|wieder|bald|heute|abend|morgen|später|bei (?:mir|uns)))*$';
const WISH = String.raw`(?:macht?(?:'?s| es) gut|bleibt? gesund|alles (?:gute|liebe)|liebe grüße|viel (?:erfolg|spaß|glück)|guten rutsch|gutes neues(?: jahr)?|gute (?:fahrt|reise|besserung|nacht)|kommt? gut (?:an|heim|nach hause)|(?:passt? (?:gut )?auf (?:dich|euch)|passen sie (?:gut )?auf sich) auf|schöne[ns]? (?:rest|tag|nachmittag|abend|feierabend|wochenende|woche|feiertage|heiligabend|weihnachten|fest|urlaub)|frohe[ns]? (?:weihnachten|feiertage|ostern|fest|neues)|(?:good|nice|great|lovely|wonderful) (?:rest|day|evening|night|weekend|week|time|trip|holidays?|christmas)|have a (?:good|nice|great) one|have fun|enjoy (?:your|the) \p{L}+|merry christmas|happy (?:holidays|new year))`;
const WISHED = String.raw`(?: (?:dir|euch|ihnen|auch|noch|dann|heute|morgen|allen|zusammen|allerseits|wünschen? (?:ich|wir)|to you|too|as well|today|tomorrow|everyone|all|ahead|jahr|(?:für|zum|zur|bei|beim|im|in|am|at|with|on) (?:(?:der|die|das|dem|den|deine[mnrs]?|eure[mnrs]?|the|your) )?\p{L}+|(?:of|von|vom) .+))*$`;
/** A clause that is a goodbye as a whole: "bis Montag schicke ich sie dir" and "das war eine schöne Woche" are none. */
const GOODBYE = new RegExp(`${LEAD}(?:${FAREWELL}|(?:bis|until|till) ${WHEN}${WHERE}|(?:wir (?:sehen|hören|sprechen)|(?:sehen|hören|sprechen) wir) uns(?: ${WHEN})?(?: wieder)?$|man (?:hört|sieht) sich$|${SAME}$|${KEEP_IN_TOUCH}${ANY_TIME}|${WISHING}${WISH}${WISHED})`, 'u');
/** The answer to a wish or a thank-you. It is a goodbye only with nothing else beside it: "Gern geschehen. Ben kommt am Freitag." is none. */
const RETURNED = new RegExp(String.raw`${LEAD}(?:(?:du|ihr|sie) auch|(?:dir |euch |ihnen )?ebenso|you as well|and you|gerne? geschehen|you're (?:very |most )?welcome|my pleasure)$`, 'u');
const NOTHING_ELSE = new RegExp(String.raw`${LEAD}(?:(?:vielen dank|thank you|danke (?:dir|euch|ihnen)) )?$`, 'u');
/** A message read out before it is sent is no goodbye of its own: "Ich schreibe Ben: Viel Erfolg morgen!" */
const READS_OUT = /(?<!\p{L})(?:schreib|geschrieb|schick|geschick|sag|gesag|antwort|geantwort|text|write|wrote|send|sent|tell|told)\p{L}*(?!\p{L})[^.!?:]*:/u;
/** The same words anywhere in what follows the sentence itself: with it they are the end, however the wish is built. */
const CLOSING = new RegExp(String.raw`(?<!\p{L})(?:${FAREWELL}|(?:(?:bis|until|till) ${WHEN}|${SAME}|${KEEP_IN_TOUCH}|${WISH})(?!\p{L}))`, 'u');
/** With the sentence before it, or as the answer to a goodbye, also a thank-you is the end; alone it is an answer like any other. */
const THANKS = new RegExp(String.raw`${LEAD}(?:danke|dankeschön|(?:vielen|besten|herzlichen) dank|thanks|thank you)(?!\p{L})`, 'u');
/** Not the end after all. "Melde dich, wenn du noch was brauchst" is none. */
const HOLDS = /(?:^|[^\p{L}])(?:aber|warte|wartet|(?<!(?:im|den|the) )moment|sekunde|stopp?|ich bleibe?|noch (?:was|etwas|eins)(?! (?:brauch|hast|ist|gibt))|eine sache|eine frage|but|wait|hold on|i'll stay|one (?:more|thing)|actually)(?!\p{L})/u;
/** They want it to stay: "Moment, ich bin gleich wieder da." – "Bis gleich!" is no end. "Warte, ach nichts, tschüss!" is. */
const WAIT = /(?<!\p{L})(?:warte|wartet|warten sie|(?<!(?:im|den|the) )moment|sekunde|stopp?|nicht auflegen|wait|hold on|hang on|one (?:sec|second|moment)|don't hang up)(?!\p{L})/u;
const TAKES_LEAVE = new RegExp(String.raw`(?<!\p{L})${FAREWELL}`, 'u');
/** After the sentence: it is taken back, or was only quoted. */
const TAKEN_BACK = /(?:^|[^\p{L}])(?:nein|doch nicht|ich höre|ich bin (?:noch|ja) da|satz|no(?! (?:problem|worries|rush))|i'm (?:still here|listening)|go ahead|sentence)(?!\p{L})/u;
/** "Ich lege jetzt auf, sobald du tschüss sagst." */
const ONLY_IF = /^[\s,;–—-]*(?:(?:und|and) )?(?:außer|es sei denn|wenn|falls|sobald|bevor|nachdem|bis (?:du|sie|ihr)|sage|sagst|sagt|sagte|if|when|once|before|after|until you|unless|as soon as|says?|said)(?!\p{L})/u;
/** The person's name after the sentence: "…, Mia." – read in the text as it is written. */
const NAME_AFTER = /(?:auf|now),\s+\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)?\s*[.!…]*\s*$/u;
/** A name at the end of a goodbye: "Bis später Mia!", "Du auch, Mia!" */
const NAME_LAST = /(?<=\p{L}),? \p{Lu}[\p{L}'-]+(?=[\s.!…]*$)/u;
const GOODBYE_WORDS = 8;
const TAIL_WORDS = 20;
/** What may stand between the sentence and what follows it: a mark, or a joining word. "Ich lege jetzt auf deinen Tisch …" is none. */
const JOINED = /^\s*(?:[^\p{L}\s]|(?:und|and|dann|also|so|then)(?!\p{L}))/u;

/** "Ja, sie auch.", "Dann melden sie sich morgen.": about others. To somebody it is written large, which is gone in small letters, so it is marked before. */
const THEY = /(?<!\p{L})(?:sie auch|(?:[Mm]elden|[Pp]assen|[Ss]chlafen) sie)(?!\p{L})/gu;
const plain = (text: string): string => text.replace(THEY, (they) => they.replace(' ', '_ ')).toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
const bare = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clauses = (said: string): string[] => said.split(CLAUSE).map((one) => one.trim()).filter(Boolean);
const sentenceIn = (said: string): RegExpExecArray | undefined => [...said.matchAll(HANG_UP)].at(-1);

/** Nothing but a short goodbye. */
export function onlyGoodbye(text: string): boolean {
  const said = plain(text);
  if (said.includes('?') || HOLDS.test(said) || bare(said).split(' ').length > GOODBYE_WORDS || READS_OUT.test(said)) return false;
  return [said, plain(text.replace(NAME_LAST, ''))].some((one) => {
    const parts = clauses(one);
    return parts.some((clause) => GOODBYE.test(clause)) || (parts.some((clause) => RETURNED.test(clause)) && parts.every((clause) => RETURNED.test(clause) || NOTHING_ELSE.test(`${clause} `)));
  });
}

/** What the person says into a goodbye is a question, or asks the voice to wait: an answer that reads like a goodbye is then none. */
function wantsMore(words: string): boolean {
  const said = plain(words);
  return said.includes('?') || (WAIT.test(said) && !TAKES_LEAVE.test(said));
}

/** Nothing but a thank-you: "Danke!", "Okay, danke dir!" */
function onlyThanks(said: string): boolean {
  const parts = clauses(said);
  return !said.includes('?') && parts.some((one) => THANKS.test(one)) && parts.every((one) => NOTHING_ELSE.test(`${one} `));
}

const CLOSINGS = new RegExp(`${CLOSING.source}|${/(?<!\p{L})(?:(?:du|ihr|sie) auch|you as well)(?!\p{L})/u.source}`, 'gu');
/** What may stand around the goodbyes in a line that is nothing else. Not "alles gut": "Servus, alles gut" asks. */
const AROUND = /^(?:(?:und|dann|also|ja|na|oh|ach|gut|okay|ok|klar|alles(?! gut)|super|perfekt|danke|dankeschön|vielen|besten|herzlichen|dank|sehr|lieb|nett|von|für|deine|eure|ihre|hilfe|dir|euch|ihnen|du|ihr|ich|wir|wünschen?|dich|auch|noch|schon|mal|ganz|einen?|schönen?|heute|morgen|abend|allen|zusammen|and|so|well|yes|sure|great|alright|thanks|thank|you|very|much|for|your|help|everything|i|wish|have|a|too|as|to|the|everyone|all) )*$/u;

/** "Ja, danke!" and "Gut, danke!" answer a question, also one written without its mark. */
const REPLIES = /(?<!\p{L})(?:ja|nein|gut|gerne?|yes|no|good|great|well|sure)(?!\p{L})/u;
/** "Jederzeit!": the end after a goodbye or a thank-you; after "Ich wollte dich noch was fragen." it says: ask. */
const ANYTIME = new RegExp(String.raw`${LEAD}(?:jederzeit|any ?time)$`, 'u');
/** The voice only thanks, or is glad to have helped: the end when all the person said was a goodbye back or a thank-you (goodbyeBack). */
const thanksBack = (said: string): boolean => (onlyThanks(said) && !REPLIES.test(said)) || (!said.includes('?') && ANYTIME.test(bare(said)));
/** "Danke und dann": there is more to come. */
const GOES_ON = /(?<!\p{L})(?:und|and)(?: (?:dann|then))?$/u;
/** All the person says is a goodbye back or a thank-you: then the voice's "Danke!" is the end too. After "Wie geht es dir heute" or "Ich schicke es dir bis morgen" it is none. */
function goodbyeBack(words: string): boolean {
  const said = plain(words);
  if (said.includes('?') || HOLDS.test(said) || GOES_ON.test(bare(said))) return false;
  const rest = said.replace(CLOSINGS, ' ');
  return (rest !== said && AROUND.test(`${bare(rest)} `.trimStart())) || onlyThanks(said);
}

/** What stands after the sentence leaves it the end: it takes nothing back and asks nothing. Did somebody speak into that answer, it may be meant for them, so then it has to be a goodbye, a wish, a thank-you or their name. */
function ends(after: string, text: string, spokenInto: boolean): boolean {
  if (after.includes('?') || HOLDS.test(after) || TAKEN_BACK.test(after) || ONLY_IF.test(after) || bare(after).split(' ').length > TAIL_WORDS) return false;
  const parts = clauses(after);
  if (!JOINED.test(after) && !GOODBYE.test(parts[0]!) && !THANKS.test(parts[0]!)) return false;
  return !spokenInto || CLOSING.test(after) || parts.some((one) => THANKS.test(one)) || NAME_AFTER.test(text);
}

/** Short actions, only as a whole answer: no examples, questions, qualifications or quotes. Never read them from a caller. */
const action = (words: RegExp): RegExp => new RegExp(String.raw`^(?:(?:ok(?:ay)?|sure|alright|klar|alles klar)[,.!]? )?(?:${words.source})[.!]*$`, 'u');
const LEAVE_CALL = action(/(?:i'm|i am) hanging up(?: (?:on my side|on my end))?|(?:(?:i'm|i am) leaving|i(?:'ll| will) leave) (?:this|the) call(?: now)?|ich verlasse (?:jetzt )?(?:den|diesen) anruf/u);
const LEAVE_ROOM = action(/(?:(?:i'm|i am) leaving|i(?:'ll| will) leave) (?:this|the) (?:meeting|room)(?: now)?|ich verlasse (?:jetzt )?(?:(?:das|dieses) meeting|(?:den|diesen) raum|die besprechung)/u);
const ASK_HOST = action(/(?:(?:i'm|i am) asking|i(?:'ll| will) ask) the host to end (?:this|the) (?:meeting|call) for (?:everyone|everybody|all)|ich bitte (?:den gastgeber|die gastgeberin|den host),? (?:das|dieses) meeting für alle zu beenden/u);

/** The voice says that it hangs up now, and nothing in that answer speaks against it. */
export function hangsUp(text: string, spokenInto = false): boolean {
  const said = plain(text);
  if (LEAVE_CALL.test(said)) return true;
  const last = sentenceIn(said);
  if (!last) return false;
  const after = said.slice(last.index + last[0].length);
  if (/^\s*[?"“”»«]/u.test(after) || QUOTE_AFTER.test(after)) return false;
  const lead = said.slice(0, last.index + (/^[^\p{L}]/u.test(last[0]) ? 1 : 0));
  const sentence = lead.slice(Math.max(...['.', '!', '?', '…'].map((mark) => lead.lastIndexOf(mark))) + 1);
  if (QUOTE_BEFORE.test(lead) || DENIED.test(sentence) || ABOUT.test(sentence.replace(SAYS_BYE, ' '))) return false;
  return !bare(after) || ends(after, text.replace(/\s+/g, ' '), spokenInto);
}

// Only a fresh admission changes a seat. Switching leads, speaking and listening do not.
// Keep snapshots by session, outside the published roster. Two joins can have the same timestamp.
type Seats = ReadonlyMap<string, symbol>;
const seats = new WeakMap<LiveVoiceSession, Seats>();
export function joinedVoiceSeat(voices: Iterable<LiveVoiceSession>, agentId: string): void {
  for (const voice of voices) seats.set(voice, new Map(seats.get(voice)).set(agentId, Symbol()));
}

function seatOf(held: Held, agentId?: string): symbol | undefined {
  return held.session && agentId ? seats.get(held.session)?.get(agentId) : undefined;
}

/** A goodbye: its timer, whether somebody spoke since, and whether they wanted more with it ("Bis wann ist Ben weg?" – "Bis Freitag.") or only said goodbye back (`bye`; `more`: one of their lines was something else, and the voice has not answered yet). `said`: by the voice itself. `left`: its last agent left, so no answer keeps it; `note`: that one's note may still come after the answer it is in. `listened`: it waited once for the words of somebody who was loud; what the voice says from then on may be an answer to them (`answered`). */
export interface Goodbye { timer?: unknown; answered?: true; asked?: boolean; bye?: boolean; more?: boolean; agentId?: string; seat?: symbol; said?: true; roomExit?: true; left?: true; note?: true; listened?: true }
/** When somebody else was last heard, whether they had only begun (no word of it yet), whether they wanted more (wantsMore), and whether all they said was a goodbye back (as in Goodbye). */
interface Heard { at: number; begins: boolean; asked: boolean; bye: boolean; more: boolean }
/** The answer a voice is in: when it began, how much sound of it came, who spoke into it, and the open sentence it may go on with. */
export interface Speaking { seats?: Seats; began: number; bytes: number; heard?: Heard; over?: true; open?: Open }
/** Words the voice stopped in the middle of: whoever speaks into a sentence cuts it into two answers ("… Ich lege" and "jetzt auf."). */
interface Open { agentId?: string; seat?: symbol; text: string; at: number; heard?: Heard }

const CUT = ' .…–—-';
/** The words of an answer that did not come to the end of their sentence. */
function unfinished(text: string): string | undefined {
  const said = text.trim();
  let end = said.length;
  while (end > 0 && CUT.includes(said[end - 1]!)) end -= 1;
  const cut = said.slice(end), left = said.slice(0, end);
  return /\p{L}/u.test(left) && (cut ? cut !== '.' : !/[.!?]["“”»«]?$/u.test(left)) ? left : undefined;
}

export interface HangUpDeps {
  timers: Timers;
  now(): number;
  /** Extra actions only in a room, not while discussing a meeting on the phone. */
  isRoom?(held: Held): boolean;
  /** A finished request to ask the host (never a goodbye), or a goodbye after playback. Without speech: last agent left. */
  go(held: Held, said: boolean, intent?: 'leave' | 'end', agentId?: string): void;
}

export class HangUps {
  private readonly deps: HangUpDeps;
  // Playback belongs to a speaker, even when several share a session. Only a last-agent tool exit is voice-wide.
  private readonly pending = new WeakMap<Held, Map<string | undefined, Goodbye>>();
  constructor(deps: HangUpDeps) { this.deps = deps; }

  /** An event of a voice, before anybody else hears it (voice-calls.ts). */
  event(held: Held, name: keyof LiveVoiceEvents, first?: unknown, agentId?: string): void {
    switch (name) {
      case 'answerStarted': {
        const speaker = held.sink?.speakingAs ? held.sink.speakingAs() : held.agentId;
        held.speaking = { seats: held.session && seats.get(held.session), began: this.deps.now(), bytes: 0, open: this.open(held.speaking) };
        this.stop(this.current(held, speaker)); // only this speaker can take its goodbye back
        return;
      }
      case 'said': this.said(held, String(first ?? ''), agentId); return;
      case 'answerDone':
        if (held.speaking) held.speaking.over = true;
        for (const goodbye of this.pending.get(held)?.values() ?? []) {
          if (goodbye.timer === undefined) this.wait(held, goodbye, ANSWER_MS); // an answer without a word
        }
        return;
      case 'speechStarted': this.other(held, ''); return;
      case 'heardPartial': case 'heard': if (String(first ?? '').trim()) this.other(held, String(first), name === 'heard'); return;
      case 'delegated': {
        const speaker = held.sink?.speakingAs ? held.sink.speakingAs() : held.agentId;
        const goodbye = this.current(held, speaker);
        if (goodbye) this.wait(held, goodbye, ANSWER_MS);
        return;
      }
      default:
    }
  }

  /** Sound of a socket voice on its way to the device. */
  sound(held: Held, bytes: number): void { if (held.speaking) held.speaking.bytes += bytes; }

  /** A piece of the person's own sound: how loud it was. */
  mic(held: Held, peak: number): void { held.levels = withLevel(held.levels, peak, this.deps.now()); }
  /** The device hears somebody speak into its microphone. */
  loud(held: Held): void { held.loudAt = this.deps.now(); }

  /** The last agent leaves the call: the voice ends the answer it is in, may still say `soon` a word, then it goes. */
  leaves(held: Held, soon: boolean): void {
    const speaks = held.speaking && !held.speaking.over; // in an answer: its end decides (said)
    const before = this.current(held, held.lastAgent);
    this.forget(held);
    const goodbye: Goodbye = { ...before, left: true, ...(speaks && soon ? { note: true as const } : {}) };
    this.wait(held, goodbye, speaks ? TALK_MS : soon ? ANSWER_MS : 0);
  }

  /** No agents remain, or the voice is gone. */
  forget(held: Held): void {
    for (const goodbye of this.pending.get(held)?.values() ?? []) this.stop(goodbye);
    this.pending.delete(held);
    held.goodbye = undefined;
  }

  private current(held: Held, agentId?: string): Goodbye | undefined {
    return held.goodbye?.left ? held.goodbye : this.pending.get(held)?.get(agentId);
  }

  private said(held: Held, text: string, agentId?: string): void {
    const now = this.deps.now(), speaking = held.speaking;
    const seat = seatOf(held, agentId);
    if (speaking && agentId && speaking.seats?.get(agentId) !== seat) return; // the answer began on a previous visit
    const prior = this.current(held, agentId);
    if (prior) this.cancel(held, prior);
    const before = prior?.left || prior?.seat === seat ? prior : undefined;
    const open = speaking?.open?.agentId === agentId && speaking?.open?.seat === seat ? speaking?.open : undefined;
    const between = speaking?.heard ?? open?.heard;
    // The same sentence goes on: only the whole of it counts. "I'm" is always written large, so after a comma it goes on unless somebody spoke in between.
    const goesOn = !!open && (/^\s*\p{Ll}/u.test(text) || (!between && /[,;:]$/u.test(open.text) && /^\s*I\b/u.test(text)));
    const wholes = open ? [`${open.text} ${text.trim()}`, `${open.text}${text.trim()}`] : []; // cut between two words, or inside one
    if (!goesOn && !before?.left && ASK_HOST.test(plain(text)) && this.deps.isRoom?.(held)) {
      if (speaking) { speaking.over = true; speaking.open = undefined; }
      if (!held.closed && !held.leaving) this.deps.go(held, true, 'end', agentId);
      return;
    }
    const leaves = (words: string, spokenInto: boolean) => hangsUp(words, spokenInto) ? 'call'
      : LEAVE_ROOM.test(plain(words)) && this.deps.isRoom?.(held) ? 'room' : undefined;
    const alone = !goesOn && leaves(text, !!speaking?.heard);
    const joined = !alone && !!open && (goesOn || !sentenceIn(plain(open.text))) && wholes.map(whole => leaves(whole, !!between)).find(Boolean);
    if (speaking) {
      const left = alone || joined ? undefined : unfinished(goesOn ? wholes[0]! : text); // the sentence is said, nothing of it is open: what comes next is an answer
      speaking.over = true;
      speaking.open = left === undefined ? undefined : { text: left, at: now, agentId, seat };
    }
    const says = alone || joined || (!!before?.said && (!before.answered || (!before.asked && (onlyGoodbye(text) || (before.bye === true && thanksBack(plain(text)))))));
    if (!says && !before?.left) return;
    // A shared voice can change speaker while the goodbye plays. A follow-up isn't a new decision to leave.
    const speaker = alone || joined ? { agentId, seat } : { agentId: before?.agentId, seat: before?.seat };
    const goodbye: Goodbye = { ...(says ? { said: true as const, ...speaker } : {}), ...(before?.left ? { left: true as const } : {}) };
    if (!goodbye.left && (alone === 'room' || joined === 'room' || before?.roomExit)) goodbye.roomExit = true;
    const played = PLAYED_MS + Math.max(0, speaking ? speaking.began + speaking.bytes / BYTES_PER_MS - now : 0);
    const heard = joined ? between : speaking?.heard; // somebody spoke into it, or into its first half
    const other = heard ? heard.at + (heard.begins ? TALK_MS : ANSWER_MS) - now : 0;
    if (heard && other > 0) Object.assign(goodbye, { answered: true, asked: heard.asked, bye: heard.bye, more: heard.more });
    this.wait(held, goodbye, Math.max(played, goodbye.roomExit ? 0 : other, before?.note ? ANSWER_MS : 0));
  }

  /** The sentence the last answer left open, for the one that begins now. */
  private open(last: Speaking | undefined): Open | undefined {
    const open = last?.open;
    return open && this.deps.now() - open.at <= TALK_MS ? { ...open, heard: last.heard ?? open.heard } : undefined;
  }

  /** Somebody else is heard: `words` so far, none when they only begin; `whole` when that is all they said. */
  private other(held: Held, words: string, whole = false): void {
    const begins = !words, asks = wantsMore(words), back = whole && goodbyeBack(words);
    const wants = (before?: { asked?: boolean; more?: boolean }): Pick<Heard, 'asked' | 'bye' | 'more'> => {
      const more = before?.more === true || (whole && !back);
      return { asked: asks || (!begins && !whole && before?.asked === true), bye: back && !more, more }; // a piece that wants nothing leaves the one before it
    };
    if (held.speaking) held.speaking.heard = { at: this.deps.now(), begins, ...wants(held.speaking.heard) };
    for (const goodbye of this.pending.get(held)?.values() ?? []) {
      Object.assign(goodbye, { answered: true }, wants(goodbye));
      if (!begins) goodbye.listened = undefined;
      if (!goodbye.roomExit && goodbye.timer !== undefined) this.wait(held, goodbye, begins ? TALK_MS : ANSWER_MS);
    }
  }

  private wait(held: Held, goodbye: Goodbye, ms: number): void {
    this.stop(goodbye);
    let pending = this.pending.get(held);
    if (!pending) { pending = new Map(); this.pending.set(held, pending); }
    pending.set(goodbye.agentId, goodbye);
    if (goodbye.left) held.goodbye = goodbye; // voice-calls still needs to time playback when nobody can speak
    const session = held.session;
    goodbye.timer = this.deps.timers.set(() => {
      if (this.current(held, goodbye.agentId) !== goodbye) return;
      if (session !== held.session || held.closed || held.leaving) { this.cancel(held, goodbye); return; }
      if (goodbye.said && !goodbye.roomExit && !goodbye.left && !goodbye.listened && justLoud(held.levels, held.loudAt, this.deps.now())) { goodbye.listened = goodbye.answered = true; this.wait(held, goodbye, WORDS_MS); return; }
      this.cancel(held, goodbye);
      const said = goodbye.said === true && goodbye.seat === seatOf(held, goodbye.agentId);
      if (said || goodbye.left) this.deps.go(held, said, 'leave', goodbye.agentId);
    }, ms);
  }

  private cancel(held: Held, goodbye: Goodbye): void {
    this.stop(goodbye);
    this.pending.get(held)?.delete(goodbye.agentId);
    if (held.goodbye === goodbye) held.goodbye = undefined;
  }

  private stop(goodbye?: Goodbye): void {
    if (goodbye?.timer === undefined) return;
    this.deps.timers.clear(goodbye.timer);
    goodbye.timer = undefined;
  }
}
