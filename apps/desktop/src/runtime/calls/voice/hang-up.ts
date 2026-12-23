// How the live voice hangs up by itself. GPT-Live over the plan has no function tools, so every engine does it the same way: the
// voice says it. Its rules (live/voice-context.ts) give it one sentence for that, and its own finished words are read for it here.
// The model decides, from the whole talk, whether it was asked to or said goodbye to; nothing here reads the person's words for a wish.
// Then the goodbye is heard to its end (a WebRTC voice's turn is over about a second after its last sound; a socket voice's sound is
// counted, for it comes faster than it plays), and whoever speaks into it is let finish: an answer that is not a goodbye keeps the call.
// Owns: that sentence as it is recognised, and the moment. Never: what then ends (voice-calls.ts), the rule text (voice-context.ts).

import type { LiveVoiceEvents } from '../../../shared/model/call-live.ts';
import type { Timers } from '../../flow/timers.ts';
import type { Held } from './voice-held.ts';

/** After the voice's turn and its counted sound: what the way to the person's speaker may still take. */
export const PLAYED_MS = 700;
/** Somebody said something into the goodbye: the voice has this long to begin an answer. */
export const ANSWER_MS = 3_000;
/** Somebody began to speak and no word of it is written yet (a socket voice writes it only at the end). */
export const TALK_MS = 10_000;
/** PCM16 mono at 24 kHz. */
const BYTES_PER_MS = 48;

const HANG_UP = /(?:^|[^\p{L}])(?:ich leg(?:e)?(?: (?:dann|also|mal))? (?:jetzt|nun)(?: (?:dann|mal))? auf|(?:dann )?leg(?:e)? ich (?:jetzt|nun)(?: (?:dann|mal))? auf|(?:i'm|i am) (?:going to hang|gonna hang|hanging) up now|i(?:'ll| will) hang up now)(?![\p{L}'])/gu;
/** Said about hanging up, not as it: a condition, a denial, a quote. */
const ABOUT = /(?:^|[^\p{L}])(?:wenn|falls|sobald|bevor|nachdem|bis du|bis sie|ob|dass|nicht|nie|kein|keine|sag|sage|sagst|sagt|sagte|sagen|satz|if|when|once|before|after|until|unless|whether|that|not|never|don't|won't|say|says|said|saying|sentence|words?)(?![\p{L}])/u;
const QUOTE_BEFORE = /["“”„«»‚‘:]\s*$/u;
const QUOTE_AFTER = /^\s*[.!]?["“”»«]/u;
/** "Danke, dass du angerufen hast, …" is a thank-you before the sentence, no talk about it. */
const THANKS_THAT = /(?:^|[^\p{L}])(?:danke?|schön|toll|gut)(?: dir| euch| ihnen)?,? dass [^,]*,/u;
/** Where a clause ends. Only one that is a goodbye as a whole counts: "bis Montag schicke ich sie dir" and "das war eine schöne Woche" are none. */
const CLAUSE = /[^\p{L}\p{N}'\s]+|\s(?=(?:und|and)\s)/u;
const LEAD = String.raw`^(?:(?:und|dann|also|ja|na|gut|okay|ok|klar|danke|and|so|then|well|yes|thanks) )*`;
const DAY = 'montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag|monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const WHEN = `(?:dann|dahin|später|bald|gleich|nachher|morgen|übermorgen|demnächst|heute abend|nächste woche|nächstes (?:mal|jahr)|zum nächsten mal|nach (?:den feiertagen|weihnachten)|then|tomorrow|next (?:time|week|year)|${DAY})`;
const WHERE = String.raw`(?: (?:dann|früh|mittag|abend|vormittag|nachmittag|um [\p{L}\p{N}]+(?: uhr)?|im \p{L}+|in der \p{L}+|euch|allen|zusammen|allerseits|then|morning|evening|at [\p{L}\p{N}]+))*$`;
const FAREWELL = String.raw`(?:tschüss|tschüß|tschüssi|tschau|ciao|servus|pfiat di|auf wiederhören|auf wiedersehen|gute nacht|bye|goodbye|good night|see you|talk (?:to you )?(?:soon|later|tomorrow)|take care(?! of))(?!\p{L})`;
const WISHING = '(?:(?:ich|wir|wünschen?|hab|habt|haben|sie|dir|euch|ihnen|auch|noch|schon|mal|einen?|i|we|wish|you|have|a) )*';
const WISH = "(?:macht?(?:'?s| es) gut|bleibt? gesund|alles gute|viel (?:erfolg|spaß|glück)|guten rutsch|schöne[ns]? (?:rest|tag|nachmittag|abend|feierabend|wochenende|woche|feiertage|heiligabend|weihnachten|urlaub)|frohe[ns]? (?:weihnachten|feiertage|ostern|fest|neues)|(?:good|nice|great|lovely|wonderful) (?:rest|day|evening|night|weekend|week|one|time|trip|holidays?|christmas)|merry christmas|happy (?:holidays|new year))";
const WISHED = String.raw`(?: (?:dir|euch|ihnen|auch|noch|dann|allen|zusammen|allerseits|to you|too|everyone|all|ahead|jahr|(?:für|zum|bei) \p{L}+|(?:of|von|vom) .+))*$`;
const GOODBYE = new RegExp(`${LEAD}(?:${FAREWELL}|(?:bis|until|till|wir (?:sehen|hören|sprechen) uns) ${WHEN}${WHERE}|${WISHING}${WISH}${WISHED})`, 'u');
/** With the sentence before it also a thank-you is the end; alone it is an answer like any other. */
const THANKS = new RegExp(String.raw`${LEAD}(?:danke|dankeschön|(?:vielen|besten|herzlichen) dank|thanks|thank you)(?!\p{L})`, 'u');
/** Not the end after all. */
const HOLDS = /(?:^|[^\p{L}])(?:aber|warte|wartet|moment|sekunde|stopp?|nein|ich bleibe?|noch (?:was|etwas|eins)|eine sache|eine frage|but|wait|hold on|i'll stay|one (?:more|thing)|actually)(?!\p{L})/u;
/** The person's name after the sentence: "…, Mia." – read in the text as it is written. */
const NAME_AFTER = /(?:auf|now),\s+\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)?\s*[.!…]*\s*$/u;
const GOODBYE_WORDS = 8;
const TAIL_WORDS = 12;
/** What may stand between the sentence and a goodbye after it: a mark, or a joining word. "Ich lege jetzt auf deinen Tisch …" is none. */
const JOINED = /^\s*(?:[^\p{L}\s]|(?:und|and|dann|also|so|then)(?!\p{L}))/u;

const plain = (text: string): string => text.toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
const bare = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const clauses = (said: string): string[] => said.split(CLAUSE).map((one) => one.trim()).filter(Boolean);

/** Nothing but a short goodbye. */
export function onlyGoodbye(text: string): boolean {
  const said = plain(text);
  return !said.includes('?') && !HOLDS.test(said) && bare(said).split(' ').length <= GOODBYE_WORDS && clauses(said).some((one) => GOODBYE.test(one));
}

/** What stands after the sentence is still its end: a goodbye, a wish, a thank-you, the person's name. */
function ends(after: string, text: string): boolean {
  if (after.includes('?') || HOLDS.test(after) || bare(after).split(' ').length > TAIL_WORDS) return false;
  const at = clauses(after).findIndex((one) => GOODBYE.test(one) || THANKS.test(one));
  return at < 0 ? NAME_AFTER.test(text) : at === 0 || JOINED.test(after);
}

/** The voice says that it hangs up now, as the last thing of its answer (a short goodbye may follow). */
export function hangsUp(text: string): boolean {
  const said = plain(text);
  const last = [...said.matchAll(HANG_UP)].at(-1);
  if (!last) return false;
  const after = said.slice(last.index + last[0].length);
  if (/^\s*[?"“”»«]/u.test(after) || QUOTE_AFTER.test(after)) return false;
  const lead = said.slice(0, last.index + (/^[^\p{L}]/u.test(last[0]) ? 1 : 0));
  const sentence = lead.slice(Math.max(...['.', '!', '?', '…'].map((mark) => lead.lastIndexOf(mark))) + 1).replace(THANKS_THAT, ' ');
  if (QUOTE_BEFORE.test(lead) || ABOUT.test(sentence)) return false;
  return !bare(after) || ends(after, text.replace(/\s+/g, ' '));
}

/** A goodbye the voice said: its timer, and whether somebody spoke since. `left`: its last agent left, so no answer keeps it; `note`: that one's note may still come after the answer it is in. */
export interface Goodbye { timer?: unknown; answered?: true; left?: true; note?: true }
/** When somebody else was last heard, and whether they had only begun: no word of it yet. */
interface Heard { at: number; begins: boolean }
/** The answer a voice is in: when it began, how much sound of it came, who spoke into it, and the open sentence it may go on with. */
export interface Speaking { began: number; bytes: number; heard?: Heard; over?: true; open?: Open }
/** Words the voice stopped in the middle of: whoever speaks into a sentence cuts it into two answers ("… Ich lege" and "jetzt auf."). */
interface Open { text: string; at: number; heard?: Heard }

/** The words of an answer that did not come to the end of their sentence. */
function unfinished(text: string): string | undefined {
  const said = text.trim(), left = said.replace(/(?:\.{2,}|[\s…–—-])+$/u, '');
  return /\p{L}/u.test(left) && (left !== said || !/[.!?]["“”»«]?$/u.test(said)) ? left : undefined;
}

export interface HangUpDeps {
  timers: Timers;
  now(): number;
  /** The goodbye was heard and nobody holds the voice back: it goes. `left`: because its last agent left. */
  go(held: Held, left: boolean): void;
}

export class HangUps {
  private readonly deps: HangUpDeps;
  constructor(deps: HangUpDeps) { this.deps = deps; }

  /** An event of a voice, before anybody else hears it (voice-calls.ts). */
  event(held: Held, name: keyof LiveVoiceEvents, first?: unknown): void {
    switch (name) {
      case 'answerStarted':
        held.speaking = { began: this.deps.now(), bytes: 0, open: this.open(held.speaking) };
        this.stop(held); // it speaks: what it says decides
        return;
      case 'said': this.said(held, String(first ?? '')); return;
      case 'answerDone': if (held.speaking) held.speaking.over = true; if (held.goodbye && held.goodbye.timer === undefined) this.wait(held, ANSWER_MS); return; // an answer without a word
      case 'speechStarted': this.other(held, true); return;
      case 'heardPartial': case 'heard': if (String(first ?? '').trim()) this.other(held, false); return;
      case 'delegated': if (held.goodbye) this.wait(held, ANSWER_MS); return;
      default:
    }
  }

  /** Sound of a socket voice on its way to the device. */
  sound(held: Held, bytes: number): void { if (held.speaking) held.speaking.bytes += bytes; }

  /** The last agent leaves the call: the voice ends the answer it is in, may still say `soon` a word, then it goes. */
  leaves(held: Held, soon: boolean): void {
    const speaks = held.speaking && !held.speaking.over; // in an answer: its end decides (said)
    held.goodbye = { left: true, ...(speaks && soon ? { note: true as const } : {}) };
    this.wait(held, speaks ? TALK_MS : soon ? ANSWER_MS : 0);
  }

  /** The voice is gone, or stays after all. */
  forget(held: Held): void { this.stop(held); held.goodbye = undefined; }

  private said(held: Held, text: string): void {
    const before = held.goodbye, now = this.deps.now(), speaking = held.speaking, open = speaking?.open;
    const whole = open ? `${open.text} ${text.trim()}` : text;
    const goesOn = !!open && (/^\s*\p{Ll}/u.test(text) || /[,;:]$/u.test(open.text)); // the same sentence: only the whole of it counts
    const alone = !goesOn && hangsUp(text);
    const joined = !alone && !!open && (goesOn || !hangsUp(open.text)) && hangsUp(whole);
    if (speaking) {
      const left = unfinished(goesOn ? whole : text);
      speaking.over = true;
      speaking.open = left === undefined ? undefined : { text: left, at: now };
    }
    if (!alone && !joined && !(before && (before.left || !before.answered || onlyGoodbye(text)))) { this.forget(held); return; }
    this.stop(held);
    held.goodbye = before?.left ? { left: true } : {};
    const played = PLAYED_MS + Math.max(0, speaking ? speaking.began + speaking.bytes / BYTES_PER_MS - now : 0);
    const heard = speaking?.heard ?? (joined ? open?.heard : undefined); // somebody spoke into it, or into its first half
    const other = heard ? heard.at + (heard.begins ? TALK_MS : ANSWER_MS) - now : 0;
    if (other > 0) held.goodbye.answered = true;
    this.wait(held, Math.max(played, other, before?.note ? ANSWER_MS : 0));
  }

  /** The sentence the last answer left open, for the one that begins now. */
  private open(last: Speaking | undefined): Open | undefined {
    const open = last?.open;
    return open && this.deps.now() - open.at <= TALK_MS ? { ...open, heard: last.heard ?? open.heard } : undefined;
  }

  private other(held: Held, begins: boolean): void {
    if (held.speaking) held.speaking.heard = { at: this.deps.now(), begins };
    if (!held.goodbye) return;
    held.goodbye.answered = true;
    if (held.goodbye.timer !== undefined) this.wait(held, begins ? TALK_MS : ANSWER_MS);
  }

  private wait(held: Held, ms: number): void {
    this.stop(held);
    const goodbye = held.goodbye;
    if (!goodbye) return;
    goodbye.timer = this.deps.timers.set(() => {
      if (held.goodbye !== goodbye) return;
      held.goodbye = undefined;
      if (!held.closed && !held.leaving) this.deps.go(held, goodbye.left === true);
    }, ms);
  }

  private stop(held: Held): void {
    if (held.goodbye?.timer === undefined) return;
    this.deps.timers.clear(held.goodbye.timer);
    held.goodbye.timer = undefined;
  }
}
