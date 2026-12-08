// The spoken "Stop" of a live call (DESIGN calls §5.5): reads the person's partial and final transcripts – only theirs
// (person-mic, person); never app or caller audio – and says when they stopped the work or let it go on. The default words
// are every language's together, whatever the app's language. A false stop kills work, so a hit is:
// - "stop" / "stopp" (also "stop it", "stop that") as the whole utterance, or as the FIRST words followed by a pause
//   (≥ 250 ms without a newer partial, or a mark like "," "." "!" the transcriber writes for one) or the end;
// - at the end of the utterance, "stop" / "stopp" or a stop phrase ("hör auf", "mach das nicht") that is a clause of its
//   own: from the start, a mark, a dash or a "nein" / "no" to the next one or the end, with nothing else in it ("Kannst du
//   bitte aufhören, hör auf"; not "Kannst du das nicht machen?" or "Hör auf deine Mutter"), and not beside its condition
//   ("Wenn der Test fertig ist, hör auf");
// - a waiting word or phrase ("warte", "wait", "halt", "cancel", "abbrechen", "hold on") only when the finished utterance
//   holds nothing else ("Warte, wie heißt die Datei?" is a question);
// - "stop" / "stopp" said twice within 3 s, each on its own ("Stop. Nein, stop."); a waiting word twice is no stop by
//   itself ("Warte, wie …?" heard once as a piece and once whole – hand check 07.12.2026).
// A "no" or "please" before it changes nothing ("Nein, stopp"), nor a "bitte" or "jetzt" inside a phrase ("Hör bitte auf"). Words count with their boundaries: "Stoppuhr" and
// "Stopp-Button" are other words, and a stop word inside a sentence ("Der Stopp ist kaputt", "Can you stop the build?") is
// no hit. Resume: a resume word or phrase that is the whole utterance ("weiter", "go on").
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
/** What may open a clause that holds a stop ("Okay stopp", "Jetzt hör auf"). */
const OPENING = new Set([...BEFORE, 'okay', 'ok', 'jetzt', 'now']);
/** What may stand inside a stop phrase ("Hör jetzt auf", "Mach das bitte nicht"). */
const INSIDE = new Set(['bitte', 'jetzt', 'mal', 'endlich', 'please']);
/** Phrases that ask to wait: like "warte", a stop only when nothing else is said. */
const WAITING = new Set(['hold on']);
/** A clause beside a stop that starts with one of these is its condition: the stop is meant for later. */
const CONDITION = new Set(['wenn', 'falls', 'sobald', 'if', 'when', 'once', 'unless']);

export interface StopWords { stop: readonly string[]; resume: readonly string[] }
export type StopVerdict = 'stop' | 'resume';

/** The words when the settings name none: every language's. */
export function defaultWords(): StopWords {
  return { stop: defaultCallWords(STOP_WORDS), resume: defaultCallWords(RESUME_WORDS) };
}

/** The words now: what the settings name (calls.stopWords / resumeWords), else the defaults. */
export function wordsFrom(calls: { stopWords?: readonly string[]; resumeWords?: readonly string[] } | undefined): StopWords {
  const base = defaultWords();
  return { stop: calls?.stopWords?.length ? calls.stopWords : base.stop, resume: calls?.resumeWords?.length ? calls.resumeWords : base.resume };
}

/** Only the person's own voice may stop agents (§5.9: a port leg the user marked as their own voice is 'person'). */
export function personSource(source: AudioSource): boolean {
  return source === 'person-mic' || source === 'person';
}

interface Token { word: string; /** a pause mark (, . ! ? ; : – … or a spaced hyphen) right after it */ mark: boolean; /** that mark ends the sentence */ end: boolean }

/** Lower-case words with their boundaries; a hyphen or an apostrophe inside a word keeps it one word. */
export function tokens(text: string): Token[] {
  const out: Token[] = [];
  const re = /([\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*)([^\p{L}\p{N}]*)/gu;
  for (const match of text.normalize('NFC').matchAll(re)) {
    out.push({ word: match[1].toLowerCase().replace(/’/g, "'"), mark: /[,.!?;:…–—]|\s-+(?=\s|$)/.test(match[2]), end: /[.!?…]/.test(match[2]) });
  }
  return out;
}

function phrase(text: string): string[] {
  return tokens(text).map((token) => token.word);
}

/** How many words from `at` the phrase takes up, fillers inside it counted; 0: it does not stand there. */
function span(all: string[], at: number, item: string[]): number {
  let i = at;
  for (const [k, word] of item.entries()) {
    while (k > 0 && all[i] !== word && INSIDE.has(all[i])) i += 1;
    if (all[i] !== word) return 0;
    i += 1;
  }
  return i - at;
}

/** Nothing but stop words and what may stand around them, and among them one that `counts`. */
function holdsOnly(all: string[], phrases: string[][], singles: Set<string>, counts: (hit: string[]) => boolean): boolean {
  let found = false;
  let counted = false;
  for (let i = 0; i < all.length;) {
    const hit = phrases.find((item) => span(all, i, item) > 0) ?? (singles.has(all[i]) ? [all[i]] : undefined);
    if (hit) {
      found = true;
      counted ||= counts(hit);
      i += span(all, i, hit);
      if (hit.length === 1 && SHARP.has(hit[0]) && (all[i] === 'it' || all[i] === 'that')) i += 1; // "stop it" is "stop"
    } else if (OPENING.has(all[i]) || (found && AFTER.has(all[i]))) i += 1;
    else return false;
  }
  return counted;
}

interface Clause { words: string[]; /** only a comma or a dash parts it from the clause before: one sentence */ joined: boolean }

/** The utterance cut at its pauses and at every "nein" / "no"; a "no" with no pause beside it is a word ("there is no stop"). */
function clauses(said: Token[]): Clause[] {
  const out: Clause[] = [];
  let words: string[] = [];
  let joined = false;
  said.forEach(({ word, mark, end }, i) => {
    const no = word === 'nein' || word === 'nee' || (word === 'no' && (i === 0 || said[i - 1].mark || mark));
    if (!no) words.push(word);
    if (!no && !mark && i < said.length - 1) return;
    if (words.length) { out.push({ words, joined }); words = []; joined = true; }
    if (no || end) joined = false;
  });
  return out;
}

/** A "stop" or a stop phrase that is a clause of its own, with no condition beside it. */
function ownClause(said: Token[], phrases: string[][], singles: Set<string>): boolean {
  const all = clauses(said);
  const firm = (hit: string[]) => (hit.length === 1 ? SHARP.has(hit[0]) : !WAITING.has(hit.join(' ')));
  return all.some((clause, i) => {
    if (!holdsOnly(clause.words, phrases, singles, firm)) return false;
    const before = clause.joined ? all[i - 1].words.slice(0, 2) : []; // "wenn …", "aber wenn …"
    const after = all[i + 1]?.joined ? all[i + 1].words.slice(0, 1) : [];
    return ![...before, ...after].some((word) => CONDITION.has(word));
  });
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
  // A phrase only once the utterance is over: a pause after it is how a longer sentence starts.
  // A finished utterance of nothing but stop and waiting words stops ("Warte, warte", "Hör auf, hör auf").
  if (final && (holdsOnly(all, multi, singles, () => true) || ownClause(said, multi, singles))) return 'stop';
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
  // Only "stop" / "stopp" count twice: a waiting word ("warte", "wait") asks for a moment and stops only as the whole utterance.
  return said.filter((token, i) => singles.has(token.word) && SHARP.has(token.word) && (i === 0 || token.mark || said[i - 1].mark || singles.has(said[i - 1].word))).length;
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
    if (verdict === 'stop' || verdict === 'first' || twice) { this.hit('stop'); this.fired = false; } // the utterance is over: the next one may stop again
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
