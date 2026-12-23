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
const GOODBYE = /(?:^|[^\p{L}])(?:tschüss|tschüß|tschau|ciao|servus|pfiat di|auf wiederhören|auf wiedersehen|bis (?:dann|später|bald|gleich|morgen|nachher)|mach'?s gut|schönen (?:tag|abend)|gute nacht|bye|goodbye|see you|talk (?:to you )?(?:soon|later)|take care|good night|have a (?:good|nice|great))(?![\p{L}])/u;
const TAIL_WORDS = 8;
/** What may stand between the sentence and a goodbye after it: a mark, or a joining word. "Ich lege jetzt auf deinen Tisch …" is none. */
const JOINED = /^\s*(?:[^\p{L}\s]|(?:und|and|dann|also|so|then)(?!\p{L}))/u;

const plain = (text: string): string => text.toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, ' ').trim();
const bare = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Nothing but a short goodbye. */
export function onlyGoodbye(text: string): boolean {
  const said = plain(text);
  return !said.includes('?') && GOODBYE.test(said) && bare(said).split(' ').length <= TAIL_WORDS;
}

/** The voice says that it hangs up now, as the last thing of its answer (a short goodbye may follow). */
export function hangsUp(text: string): boolean {
  const said = plain(text);
  const last = [...said.matchAll(HANG_UP)].at(-1);
  if (!last) return false;
  const after = said.slice(last.index + last[0].length);
  if (/^\s*[?"“”»«]/u.test(after) || QUOTE_AFTER.test(after)) return false;
  const lead = said.slice(0, last.index + (/^[^\p{L}]/u.test(last[0]) ? 1 : 0));
  const sentence = lead.slice(Math.max(...['.', '!', '?', '…'].map((mark) => lead.lastIndexOf(mark))) + 1);
  if (QUOTE_BEFORE.test(lead) || ABOUT.test(sentence)) return false;
  return !bare(after) || (onlyGoodbye(after) && (JOINED.test(after) || GOODBYE.exec(after.trim())?.index === 0));
}

/** A goodbye the voice said: its timer, and whether somebody spoke since. */
export interface Goodbye { timer?: unknown; answered?: true }
/** The answer a voice is in: when it began, how much sound of it came, and when somebody else was last heard. */
export interface Speaking { began: number; bytes: number; otherAt?: number; talking?: true; over?: true }

export interface HangUpDeps {
  timers: Timers;
  now(): number;
  /** The goodbye was heard and nobody holds the voice back: it goes. */
  go(held: Held): void;
}

export class HangUps {
  private readonly deps: HangUpDeps;
  constructor(deps: HangUpDeps) { this.deps = deps; }

  /** An event of a voice, before anybody else hears it (voice-calls.ts). */
  event(held: Held, name: keyof LiveVoiceEvents, first?: unknown): void {
    switch (name) {
      case 'answerStarted':
        held.speaking = { began: this.deps.now(), bytes: 0 };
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
    held.goodbye = {};
    this.wait(held, held.speaking && !held.speaking.over ? TALK_MS : soon ? ANSWER_MS : 0); // in an answer: its end decides (said)
  }

  /** The voice is gone, or stays after all. */
  forget(held: Held): void { this.stop(held); held.goodbye = undefined; }

  private said(held: Held, text: string): void {
    const before = held.goodbye;
    if (held.speaking) held.speaking.over = true;
    if (!hangsUp(text) && !(before && (!before.answered || onlyGoodbye(text)))) { this.forget(held); return; }
    this.stop(held);
    held.goodbye = {};
    const now = this.deps.now(), speaking = held.speaking;
    const played = PLAYED_MS + Math.max(0, speaking ? speaking.began + speaking.bytes / BYTES_PER_MS - now : 0);
    const other = speaking?.otherAt === undefined ? 0 : speaking.otherAt + (speaking.talking ? TALK_MS : ANSWER_MS) - now; // somebody spoke into it
    if (other > 0) held.goodbye.answered = true;
    this.wait(held, Math.max(played, other));
  }

  private other(held: Held, begins: boolean): void {
    if (held.speaking) { held.speaking.otherAt = this.deps.now(); held.speaking.talking = begins || undefined; }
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
      if (!held.closed && !held.leaving) this.deps.go(held);
    }, ms);
  }

  private stop(held: Held): void {
    if (held.goodbye?.timer === undefined) return;
    this.deps.timers.clear(held.goodbye.timer);
    held.goodbye.timer = undefined;
  }
}
