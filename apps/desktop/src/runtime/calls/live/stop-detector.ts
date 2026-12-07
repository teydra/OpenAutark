// The spoken "Stop" of a live call (DESIGN calls §5.5): reads the person's partial and final transcripts – only theirs
// (person-mic, person); never app or caller audio – and says when they stopped the work or let it go on. The default words
// are every language's together, whatever the app's language. A false stop kills work, so a hit is: "stop" / "stopp" (also
// "stop it", "stop that") as the whole utterance, or as the FIRST words followed by a pause (≥ 250 ms without a newer
// partial, or a mark like "," "." "!" the transcriber writes for one) or the end; any other single stop word ("warte",
// "wait", "halt", "cancel", "abbrechen") and every stop phrase ("hör auf", "mach das nicht", "hold on") only when the
// finished utterance holds nothing else ("Warte, wie heißt die Datei?" and "Kannst du das nicht machen?" are questions);
// a "no" or "please" before it changes nothing ("Nein, stopp"). A single stop word said twice within 3 s, each on its own
// ("Stop. Nein, stop."). Words count with their boundaries: "Stoppuhr" and "Stopp-Button" are other words, and a stop word
// inside a sentence ("Der Stopp ist kaputt", "Can you stop the build?") is no hit. Resume: a resume word or phrase that is
// the whole utterance ("weiter", "go on").
// Owns: the word rules, the pause and the twice window. Never: what a stop does (stop.ts), settings reads (live-wiring.ts).

import type { Timers } from '../../flow/timers.ts';
import { RESUME_WORDS, STOP_WORDS, defaultCallWords, type AudioSource } from '../../../shared/model/call-live.ts';

/** A pause after a lone first stop word that makes it a stop. */
export const STOP_PAUSE_MS = 250;
/** A stop word said twice within this is a stop wherever it stands. */
export const STOP_TWICE_MS = 3_000;
/** The words that already stop as the first word before a pause. */
const SHARP = new Set(['stop', 'stopp']);
/** Words that may stand before a stop without changing it ("Nein, stopp", "Bitte hör auf"). */
const BEFORE = new Set(['nein', 'nee', 'no', 'bitte', 'please']);
/** And after a stop phrase ("hör auf damit"). */
const AFTER = new Set(['damit', 'bitte', 'please', 'jetzt', 'now', 'mal']);

export interface StopWords { stop: readonly string[]; resume: readonly string[] }
export type StopVerdict = 'stop' | 'resume';

/** The words when the settings name none: every language's. */
export function defaultWords(): StopWords {
  return { stop: defaultCallWords(STOP_WORDS), resume: defaultCallWords(RESUME_WORDS) };
}

/** Only the person's own voice may stop agents (§5.9: a port leg the user marked as their own voice is 'person'). */
export function personSource(source: AudioSource): boolean {
  return source === 'person-mic' || source === 'person';
}

interface Token { word: string; /** a pause mark (, . ! ? ; : – …) right after it */ mark: boolean }

/** Lower-case words with their boundaries; a hyphen or an apostrophe inside a word keeps it one word. */
export function tokens(text: string): Token[] {
  const out: Token[] = [];
  const re = /([\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*)([^\p{L}\p{N}]*)/gu;
  for (const match of text.normalize('NFC').matchAll(re)) {
    out.push({ word: match[1].toLowerCase().replace(/’/g, "'"), mark: /[,.!?;:…–—]/.test(match[2]) });
  }
  return out;
}

function phrase(text: string): string[] {
  return tokens(text).map((token) => token.word);
}

/** Nothing but stop words and what may stand around them, at least one stop phrase among them. */
function onlyStopPhrases(all: string[], phrases: string[][], singles: Set<string>): boolean {
  let found = false;
  for (let i = 0; i < all.length;) {
    const hit = phrases.find((item) => item.every((word, k) => all[i + k] === word));
    if (hit) { found = true; i += hit.length; } else if (singles.has(all[i]) || BEFORE.has(all[i]) || (found && AFTER.has(all[i]))) i += 1;
    else return false;
  }
  return found;
}

/** What one text says on its own: 'stop', 'resume', 'first' (a "stop" so far on its own – a stop once a pause follows) or nothing. */
export function readUtterance(text: string, words: StopWords, final: boolean): StopVerdict | 'first' | undefined {
  const said = tokens(text);
  if (!said.length) return undefined;
  const all = said.map((token) => token.word);
  const singles = new Set(words.stop.map(phrase).filter((item) => item.length === 1).map((item) => item[0]));
  const multi = words.stop.map(phrase).filter((item) => item.length > 1);
  const whole = (item: string[]) => item.length === all.length && item.every((word, k) => all[k] === word);
  if (words.resume.map(phrase).some((item) => item.length && whole(item))) return 'resume';
  // A phrase or a weak word only once the utterance is over and holds nothing else: a pause after it is how a question starts.
  if (final && onlyStopPhrases(all, multi, singles)) return 'stop';
  const start = all.findIndex((word) => !BEFORE.has(word));
  if (start < 0 || !singles.has(all[start])) return undefined;
  if (!SHARP.has(all[start])) return final && all.length === start + 1 ? 'stop' : undefined;
  const end = start + (all[start + 1] === 'it' || all[start + 1] === 'that' ? 2 : 1); // "stop it" is "stop"
  if (all.length === end) return final ? 'stop' : 'first';
  if (said[end - 1].mark) return 'stop'; // "Stop, nimm den Server" – the transcriber heard the pause
  return undefined;
}

/**
 * How often a single stop word stands on its own in the text – first, after a mark or another stop word, or with a mark
 * after it ("Stop. Nein, stop.", "stop stop"); one inside a sentence ("can you stop the build") does not count.
 */
function singleCount(text: string, words: StopWords): number {
  const singles = new Set(words.stop.map(phrase).filter((item) => item.length === 1).map((item) => item[0]));
  const said = tokens(text);
  return said.filter((token, i) => singles.has(token.word) && (i === 0 || token.mark || said[i - 1].mark || singles.has(said[i - 1].word))).length;
}

export interface StopDetectorDeps {
  words: () => StopWords;
  now: () => number;
  timers: Timers;
  /** A hit: the stop or resume, with the time the hit was decided. */
  onHit(verdict: StopVerdict, at: number): void;
}

/**
 * One per call. partial() and final() take the person's transcripts as they come; one utterance gives at most one hit
 * (its later partials and its final add nothing), and final() starts the next utterance.
 */
export class StopDetector {
  private readonly deps: StopDetectorDeps;
  private pause: unknown;
  private fired = false;
  /** When single stop words were said, newest last (the twice rule). */
  private said: number[] = [];
  /** Stop words already counted in the running utterance (its partials grow). */
  private counted = 0;

  constructor(deps: StopDetectorDeps) {
    this.deps = deps;
  }

  partial(text: string, source: AudioSource): void {
    if (!personSource(source) || this.fired) return;
    this.clearPause();
    const verdict = readUtterance(text, this.deps.words(), false);
    if (verdict === 'stop') { this.hit('stop'); return; }
    if (this.twice(text)) { this.hit('stop'); return; }
    if (verdict === 'first') this.pause = this.deps.timers.set(() => { this.pause = undefined; if (!this.fired) this.hit('stop'); }, STOP_PAUSE_MS);
  }

  final(text: string, source: AudioSource): void {
    if (!personSource(source)) return;
    this.clearPause();
    const already = this.fired;
    this.fired = false;
    const twice = this.twice(text);
    this.counted = 0;
    if (already) return;
    const verdict = readUtterance(text, this.deps.words(), true);
    if (verdict === 'stop' || verdict === 'first' || twice) this.hit('stop');
    else if (verdict === 'resume') this.deps.onHit('resume', this.deps.now());
  }

  close(): void {
    this.clearPause();
  }

  private hit(verdict: StopVerdict): void {
    this.fired = true;
    this.said = []; // the words that made this stop count for no later one
    this.clearPause();
    this.deps.onHit(verdict, this.deps.now());
  }

  /** Counts the utterance's new stop words in; true when two fall within STOP_TWICE_MS. */
  private twice(text: string): boolean {
    const count = singleCount(text, this.deps.words());
    const now = this.deps.now();
    for (let i = this.counted; i < count; i++) this.said.push(now);
    this.counted = Math.max(this.counted, count);
    this.said = this.said.filter((at) => now - at <= STOP_TWICE_MS);
    return this.said.length >= 2;
  }

  private clearPause(): void {
    if (this.pause === undefined) return;
    this.deps.timers.clear(this.pause);
    this.pause = undefined;
  }
}
