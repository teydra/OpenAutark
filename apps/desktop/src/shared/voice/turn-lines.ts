// GPT-Live writes down what a microphone hears as one growing text, and people who talk to each other stay one single turn of
// it for minutes (real session 22.12.2026: 44 s, ten changes of voice, no end of turn). The microphone's own turns are known
// beside it: when each began and ended, and – once a hearing model was asked (voices.ts) – its words and its voice. This file
// lays the two over each other: which of the heard words belong to which microphone turn.
// Words are stronger than time: a turn takes its voice to the text only where its own first words stand there; by time alone it
// ends the turn before it, and its words stay without a voice. A wrong name is worse than none.
// Owns: these pure rules. Never: asks who spoke, stores a line or a label (runtime/calls/live/turn-speakers.ts).

/** One word of the live text as it was written, and when its first letter arrived. */
export interface HeardWord { text: string; key: string; at: number }

/** One turn at the microphone, on the clock of the words' arrival. */
export interface MicTurn {
  turn: number;
  at: number;
  end: number;
  /** Asked and answered; until then its voice may still come. */
  settled?: boolean;
  /** What the hearing model heard; `whole`: it heard the turn from start to end. */
  words?: string;
  whole?: boolean;
  /** Whose voice, once known. */
  speaker?: string;
}

/** The words `from` … `to` (not included) belong to `turn`; `speaker` only when that is sure. No turn: nobody's yet. */
export interface HeardSpan { from: number; to: number; turn?: MicTurn; speaker?: string }

/** A turn's first word arrives 1.2–1.4 s after it began, the last one of the turn before at most 0.35 s after (22.12.2026). */
const FIRST_WORD_MS = 700;
/** Its words are looked for from its beginning up to so much later (a slow line). */
const SEEK_MS = 5_000;
/** A word this long after a turn's end is not its own, unless the hearing model heard it in the turn. */
const AFTER_END_MS = 800;
/** So many of a turn's first words are compared. */
const COMPARED = 5;
/** More words than the hearing model heard: somebody else speaks in there too. */
const EXTRA_WORDS = 3;

export const wordKey = (text: string): string => text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
const keysOf = (text: string): string[] => text.split(/\s+/).map(wordKey).filter(Boolean);

/** The same word as two ears wrote it: equal, or a letter or two apart in a longer one. */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return a !== '';
  const longer = Math.max(a.length, b.length);
  if (longer < 4 || Math.abs(a.length - b.length) > 2) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]! <= Math.floor(longer / 4);
}

/** Marks that end what stands before them. */
const MARKS = /^[.,;:!?…]+$/;
/** Between such a mark and the next word where no space was written (".Gut", "geprüft.Gut"); not in "z.B.", "U.S." or "3.5". */
const JOINED = /(?<=[.!?…])(?=\p{Lu}(?![\p{Lu}.]))|(?<=[,;:])(?=\p{L})/u;
/** What stands without a space in it, cut where two words were only joined by a mark. */
const pieces = (text: string): string[] => (text.match(/\s+|\S+/g) ?? []).flatMap((piece) => piece.split(JOINED));

/** So many words on each side of a cut are laid over the same text written anew. */
const LAID_WORDS = 100;
/** One word written anew becomes at most so many more ("beim": "mit dem"); what is beyond them was not in the text before. */
const MORE_WORDS = 2;

/** How many words have to be put in, left out or changed to make `words` of the first 0, 1, 2 … words of `fresh`. */
function changes(words: readonly string[], fresh: readonly string[]): number[] {
  let row = Array.from({ length: fresh.length + 1 }, (_, j) => j);
  for (const [i, word] of words.entries()) {
    const next = [i + 1];
    for (let j = 1; j <= fresh.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (sameWord(word, fresh[j - 1]!) ? 0 : 1));
    row = next;
  }
  return row;
}

/**
 * Where the place `cut` of `old` is in `fresh`, the same text written anew (both as keys). Undefined: it is another text –
 * beside the words one of them is longer by, more than half of the shorter one would have to change.
 */
function sameCut(old: readonly string[], cut: number, fresh: readonly string[]): number | undefined {
  const before = changes(old.slice(0, cut), fresh);
  const after = changes(old.slice(cut).reverse(), [...fresh].reverse()).reverse();
  const all = before.map((count, j) => count + after[j]!);
  const least = Math.min(...all);
  if ((least - Math.abs(old.length - fresh.length)) * 2 > Math.min(old.length, fresh.length)) return undefined;
  const places = all.flatMap((count, j) => (count === least ? [j] : []));
  // Several fit as well: words that are new at the cut stand in no line yet, so they follow it, unless they are the last written ones anew.
  const ends = places.filter((j) => sameWord(fresh[j - 1] ?? '', old[cut - 1] ?? '')).sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut));
  const begins = places.find((j) => j <= places[0]! + MORE_WORDS && sameWord(fresh[j] ?? '', old[cut] ?? ''));
  return ends[0] ?? begins ?? places[0];
}

/** The words of a call's live text as they arrive, over all its turns; the newest `keep` stay. Positions go on counting. */
export class HeardTape {
  private words: HeardWord[] = [];
  private first = 0;
  private open = '';
  private openAt = 0;
  private readonly keep: number;

  constructor(keep = 4_000) { this.keep = keep; }

  get from(): number { return this.first; }
  get length(): number { return this.first + this.words.length; }
  word(position: number): HeardWord | undefined { return this.words[position - this.first]; }

  /**
   * The open turn's text as far as it is known now. It grows; a text that does not go on is the open turn written anew: its
   * words take the old one's place and their times. Lines cut from it already stay (`written`: the tape's words before it stand
   * in the chat, as they were first heard); only what follows them is anew, so no word is said twice and none is left out.
   */
  grow(text: string, at: number, written = 0): void {
    if (!this.open) this.openAt = this.length;
    const goesOn = text.startsWith(this.open);
    const added = goesOn ? text.slice(this.open.length) : text;
    if (!goesOn && written > this.openAt) { this.open = text; this.anew(text, at, Math.max(written, this.first)); return; }
    const before = goesOn || this.openAt < this.first ? [] : this.words.slice(this.openAt - this.first);
    if (!goesOn) this.words.splice(Math.max(0, this.openAt - this.first));
    let fresh = !goesOn || !this.open;
    this.open = text;
    for (const piece of pieces(added)) {
      if (!piece.trim()) { fresh = true; continue; }
      const last = this.length > this.openAt ? this.words.at(-1) : undefined;
      if (!last && MARKS.test(piece)) continue; // the end of what was said before the open turn
      if (last && JOINED.test(last.text.slice(-1) + piece)) fresh = true;
      // A chunk ends inside a word ("Ein" + "verstanden") or brings the mark of the word before (" ." + "Gut").
      if (last && (!fresh || !wordKey(piece))) { last.text += (fresh && !MARKS.test(piece) ? ' ' : '') + piece; last.key = wordKey(last.text); }
      else this.words.push({ text: piece, key: wordKey(piece), at: before[this.length - this.openAt]?.at ?? at });
      fresh = false;
    }
    if (this.words.length > this.keep) { const gone = this.words.length - this.keep; this.words.splice(0, gone); this.first += gone; }
  }
  /** The open turn's words from `written` on are those `text` has after the same place. */
  private anew(text: string, at: number, written: number): void {
    const fresh: string[] = [];
    for (const piece of pieces(text)) {
      if (!piece.trim() || (!fresh.length && MARKS.test(piece))) continue;
      if (wordKey(piece) || !fresh.length) fresh.push(piece);
      else fresh[fresh.length - 1] += (MARKS.test(piece) ? '' : ' ') + piece;
    }
    // The new text may have more or fewer words before that place: all around it, laid over each other, show where it is.
    const count = written - this.openAt;
    const back = Math.min(LAID_WORDS, written - Math.max(this.openAt, this.first));
    const old = this.words.slice(written - this.first - back, written - this.first + LAID_WORDS).map((word) => word.key);
    const cut = sameCut(old, back, fresh.slice(count - back, count + LAID_WORDS).map(wordKey));
    if (cut === undefined) return; // another text: what was heard so far stays, nothing is said twice or lost
    const before = this.words.splice(written - this.first);
    this.words.push(...fresh.slice(count - back + cut).map((piece, i) => ({ text: piece, key: wordKey(piece), at: before[i]?.at ?? at })));
  }

  /** The open turn ended: the next text begins a new one. */
  end(): void { this.open = ''; }

  text(from: number, to: number): string {
    return this.words.slice(Math.max(0, from - this.first), Math.max(0, to - this.first)).map((word) => word.text).join(' ');
  }
}

/** Where `turn` begins on the tape, not before `after`; `sure`: its own first words stand there. */
function begin(tape: HeardTape, turn: MicTurn, after: number): { at: number; sure: boolean } | undefined {
  let byTime: number | undefined;
  for (let i = Math.max(after, tape.from); i < tape.length; i++) if (tape.word(i)!.at >= turn.at + FIRST_WORD_MS) { byTime = i; break; }
  const heard = keysOf(turn.words ?? '').slice(0, COMPARED);
  let best: { at: number; score: number; off: number } | undefined;
  for (let i = Math.max(after, tape.from); heard.length && i < tape.length; i++) {
    const at = tape.word(i)!.at;
    if (at < turn.at) continue;
    if (at > turn.at + SEEK_MS) break;
    // One of the two may have missed the first word, so a turn may also begin with its second.
    for (const skip of heard.length > 2 ? [0, 1] : [0]) {
      if (!sameWord(tape.word(i)!.key, heard[skip]!)) continue;
      const want = heard.length - skip;
      let score = 0;
      for (let j = 0; j < want; j++) if (sameWord(tape.word(i + j)?.key ?? '', heard[skip + j]!)) score++;
      const off = Math.abs(i - (byTime ?? tape.length));
      if (score >= Math.max(1, Math.ceil(want * 0.6)) && (!best || score > best.score || (score === best.score && off < best.off))) best = { at: i, score, off };
    }
  }
  if (!best) return byTime === undefined || tape.word(byTime)!.at > turn.end + AFTER_END_MS ? undefined : { at: byTime, sure: false };
  let at = best.at;
  // A first word only the live voice wrote down belongs to the turn when it came in the turn's time.
  while (at > after && at > tape.from && tape.word(at - 1)!.at >= turn.at + FIRST_WORD_MS) at--;
  return { at, sure: true };
}

/** The tape's words from `from` on, split by the microphone's turns (oldest first). Every word is in exactly one span. */
export function spansOf(tape: HeardTape, turns: readonly MicTurn[], from = tape.from): HeardSpan[] {
  const starts: Array<{ at: number; sure: boolean; turn: MicTurn }> = [];
  let after = tape.from;
  for (const turn of [...turns].sort((a, b) => a.at - b.at)) {
    const found = begin(tape, turn, after);
    if (!found) continue;
    if (starts.at(-1)?.at === found.at) { // two turns, one place: the one whose words stand there
      if (!found.sure || starts.at(-1)!.sure) continue;
      starts.pop();
    }
    starts.push({ ...found, turn });
    after = found.at;
  }
  const spans: HeardSpan[] = [];
  const add = (span: HeardSpan) => { const cut = { ...span, from: Math.max(span.from, from) }; if (cut.from < cut.to) spans.push(cut); };
  add({ from: tape.from, to: starts[0]?.at ?? tape.length });
  starts.forEach((start, i) => {
    const next = starts[i + 1]?.at ?? tape.length;
    let to = start.at;
    const { turn } = start;
    const words = keysOf(turn.words ?? '');
    const heard = words.length;
    // A word that comes later (the live voice fell behind) is still the turn's own where the hearing model heard it there.
    const own = (i: number) => start.sure && words.slice(Math.max(0, i - start.at - 1), i - start.at + 2).some((key) => sameWord(tape.word(i)!.key, key));
    while (to < next && (tape.word(to)!.at <= turn.end + AFTER_END_MS || own(to))) to++;
    const fits = !turn.whole || to - start.at <= heard + Math.max(EXTRA_WORDS, heard / 2);
    add({ from: start.at, to, turn, ...(start.sure && fits && turn.speaker ? { speaker: turn.speaker } : {}) });
    add({ from: to, to: next });
  });
  return spans;
}

/** The one voice of the words `from` … `to`, or undefined: several, one of them unknown, or words nobody's turn holds. */
export function speakerOf(spans: readonly HeardSpan[], from: number, to: number): string | undefined {
  const inside = spans.filter((span) => span.from < to && span.to > from);
  const voices = new Set(inside.map((span) => span.speaker));
  return voices.size === 1 ? [...voices][0] : undefined;
}

/** From when to when somebody spoke, by the microphone's turns. */
export interface SaidTime { from: number; to: number }

/** When the one voice of the words `from` … `to` said them. */
export function saidOf(spans: readonly HeardSpan[], from: number, to: number): SaidTime | undefined {
  const turns = spans.flatMap((span) => (span.from < to && span.to > from && span.turn ? [span.turn] : []));
  if (!turns.length || !speakerOf(spans, from, to)) return undefined;
  return { from: Math.min(...turns.map((turn) => turn.at)), to: Math.max(...turns.map((turn) => turn.end)) };
}

/** A line as the call's chat holds it: whose, when that voice spoke, its words. */
export interface TimedLine extends SaidTime { speaker: string; text: string }
/** A cutter begins a turn this long before its first sound (turns.ts). */
const LEAD_MS = 300;
/** Two clocks and the way of a turn's sound to the PC lie between a recording's turn and the same words' line. */
const APART_MS = 3_000;

/**
 * Who said a recording's turn that begins at `at`: the line nearest in time that holds its first words. A turn nobody
 * understood goes by time alone. One or two words ("Ja") stand in many a line: outside a line's time they are only its own when
 * it holds hardly more. No line fits: undefined.
 */
export function voiceAt(lines: readonly TimedLine[], at: number, words: string): string | undefined {
  const probe = at + LEAD_MS;
  const away = (line: TimedLine) => Math.max(0, line.from - probe, probe - line.to);
  const first = keysOf(words).slice(0, COMPARED);
  const holds = (line: TimedLine) => {
    const held = keysOf(line.text);
    if (first.length < 3 && away(line) > 0 && held.length > first.length + 1) return false;
    return held.some((_, i) => {
      const near = held.slice(i, i + first.length + 1);
      return first.filter((word) => near.some((one) => sameWord(one, word))).length >= first.length * 0.6;
    });
  };
  const near = lines.filter((line) => away(line) <= (first.length ? APART_MS : LEAD_MS)).sort((a, b) => away(a) - away(b) || b.from - a.from);
  return (first.length ? near.find(holds) : near[0])?.speaker;
}

export interface LineCut { from: number; to: number; speaker?: string; said?: SaidTime }

const plainCut = ({ from, to, speaker, said }: LineCut): LineCut => ({ from, to, ...(speaker ? { speaker } : {}), ...(said ? { said } : {}) });

const merged = (spans: readonly HeardSpan[]): Array<LineCut & { waits: boolean }> => {
  const cuts: Array<LineCut & { waits: boolean }> = [];
  for (const [i, span] of spans.entries()) {
    // Words after a turn's end may still get a turn of their own, but not once a later turn is known: turns come in order.
    const waits = !span.speaker && (span.turn ? !span.turn.settled : i === spans.length - 1);
    const last = cuts.at(-1);
    // One voice's turns after each other are one line; so are places nobody will be found for. What still waits stands alone.
    if (last && !waits && !last.waits && last.speaker === span.speaker) last.to = span.to;
    else cuts.push({ from: span.from, to: span.to, waits });
    const cut = cuts.at(-1)!;
    if (span.speaker && span.turn) Object.assign(cut, { speaker: span.speaker, said: { from: cut.said?.from ?? span.turn.at, to: span.turn.end } });
  }
  return cuts;
};

/** The lines of an ended turn: one per voice, and one for each place whose voice is not known (yet). */
export function linesOf(spans: readonly HeardSpan[]): LineCut[] {
  return merged(spans).map(plainCut);
}

/** The lines of a turn still running that are over: all before the last known voice began to speak. */
export function readyLines(spans: readonly HeardSpan[]): LineCut[] {
  const cuts = merged(spans);
  const last = cuts.findLastIndex((cut) => cut.speaker);
  const waits = cuts.findIndex((cut) => cut.waits && cut.from < (cuts[last]?.from ?? 0));
  return cuts.slice(0, Math.max(0, waits >= 0 ? waits : last)).map(plainCut);
}
