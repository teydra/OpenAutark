// Who spoke at one microphone while a voice runs that cannot say it (GPT-Live over WebRTC; findings of 22.12.2026). The window
// sends the microphone's turns, the voice the words as one growing text; a hearing model says whose each turn is (voices.ts),
// turn-lines.ts lays both over each other. Once two voices are known, every line carries its voice, and a text that people keep
// open for minutes is written line by line as the voice changes ("early" lines).
// One voice alone costs next to nothing and changes nothing: its turns are asked about in a few small batches, its lines stay
// as they are, without a label. What cannot be asked (no plan login that hears, three failures in a row) stays silent for good.
// The agent's own voice out of a loudspeaker is nobody: a new voice counts only when the live voice wrote its words down as the
// person's, and they are not what the agent just said.
// Owns: one call's turns, voices and the order of asking – in memory only, gone with the call. Never: a stored line itself or
// the request (mic-turns.ts gives both), a word or a sound in the log.

import type { Timers } from '../../flow/timers.ts';
import { isPlaceholder, nextPlaceholder } from '../../../shared/voice/speaker.ts';
import { HeardTape, linesOf, readyLines, speakerOf, spansOf, wordKey, type MicTurn } from '../../../shared/voice/turn-lines.ts';
import { parseVoices, voicesAsk, type VoicesAnswer, type VoicesAsk, type VoiceSaid } from '../../../shared/voice/voices.ts';

/** `early`: the live text it stands in still goes on. `apart`: never onto the line before (another voice, or an unknown one). */
export interface HeardLine { speaker?: string; early?: boolean; apart?: boolean }

export interface TurnSpeakersDeps {
  now(): number;
  timers: Timers;
  ask(ask: VoicesAsk, signal: AbortSignal): Promise<VoicesAnswer>;
  /** Stores a line; the id of the row that holds it, undefined when it was not stored. */
  write(text: string, line: HeardLine): string | undefined;
  label(rowId: string, speaker: string): void;
  rename(placeholder: string, name: string): void;
  /** Who is in the call, as text. */
  participants(): string;
}

/** One turn as the window heard it; `whole`: `pcm` (16 kHz PCM16) holds all of it. */
export interface HeardTurn { at: number; end: number; pcm: Uint8Array; whole: boolean }

/** While one voice is known: asked after so many turns, or when the oldest waited so long. */
const ALONE: ReadonlyArray<{ turns: number; ms: number }> = [{ turns: 3, ms: 15_000 }, { turns: 6, ms: 45_000 }, { turns: 4, ms: 120_000 }];
/** One voice for that many asks: the next is this long after the last, and the window sends nothing until then. */
const SETTLED_ASKS = 2;
const REST_MS = 120_000;
/** The most new turns in one request. */
const BATCH = 8;
/** A turn without a word this long after its end is noise or an echo: never asked about. */
const SILENT_MS = 2_500;
const FAILURES = 3;
const PAUSE_MS = 5_000;
/** After the call's end the last turns get so long. */
const END_MS = 15_000;
const TURNS_KEPT = 80;
const ROWS_KEPT = 80;
/** Known turns of each voice that go along to compare. */
const SAMPLES = 2;
const SAID_LAST = 6;
/** The agent's words of this time may still come out of a loudspeaker. */
const ECHO_MS = 30_000;
const ECHO_SHARE = 0.6;

type Turn = MicTurn & { pcm?: Uint8Array };
interface Row { id: string; from: number; to: number; speaker?: string }
interface Voice { label: string; samples: Uint8Array[] }

const low = (label: string) => label.toLowerCase();
const keys = (text: string) => text.split(/\s+/).map(wordKey).filter(Boolean);
const pairs = (words: readonly string[]) => words.slice(1).map((word, i) => `${words[i]} ${word}`);

export class TurnSpeakers {
  private readonly deps: TurnSpeakersDeps;
  private readonly tape = new HeardTape();
  private turns: Turn[] = [];
  private rows: Row[] = [];
  private voices: Voice[] = [];
  /** Every placeholder this call ever gave: a number is never given twice. */
  private readonly given = new Set<string>();
  private agent: Array<{ at: number; words: string[] }> = [];
  /** Where the open text begins on the tape, and up to where it stands in the chat already. */
  private start = 0;
  private written = 0;
  private by: unknown;
  private last = 0;
  /** Two voices were heard in this call. */
  private many = false;
  private state: 'on' | 'ending' | 'off' = 'on';
  private asked = 0;
  private askedAt = 0;
  private failures = 0;
  private notBefore = 0;
  private busy?: AbortController;
  private timer?: unknown;
  private cap?: unknown;

  constructor(deps: TurnSpeakersDeps) { this.deps = deps; }

  /** Whether more turns are of use. */
  get wants(): boolean { return this.state === 'on'; }
  /** For so long none is needed: one voice alone, asked about just now. */
  get holdMs(): number { return this.many || this.asked < SETTLED_ASKS ? 0 : Math.max(0, this.askedAt + REST_MS - this.deps.now()); }

  /** The open text as far as it is known; `by`: the session that hears. Returns what of it stands in no line yet. */
  partial(text: string, by?: unknown): string {
    this.listen(text, by);
    if (this.many) this.plan();
    return this.rest(text);
  }

  private rest(text: string): string { return this.written === this.start ? text : this.tape.text(this.written, this.tape.length); }

  /** The text is over: what is not written yet becomes its line, or one line per voice. Returns that rest. */
  final(text: string, by?: unknown): string {
    this.listen(text, by);
    const rest = this.rest(text);
    const to = this.tape.length;
    const apart = this.many && this.state !== 'off';
    const spans = this.many ? spansOf(this.tape, this.turns, this.written) : [];
    const cuts = apart ? linesOf(spans) : [{ from: this.written, to, speaker: speakerOf(spans, this.written, to) }];
    if (this.written === this.start && cuts.length <= 1) this.write(text, this.start, to, cuts[0]?.speaker);
    else for (const cut of cuts) this.write(this.tape.text(cut.from, cut.to), cut.from, cut.to, cut.speaker);
    this.close();
    return rest;
  }

  /** The text is over and no line (an account's name read out loud). */
  drop(text: string, by?: unknown): void {
    this.listen(text, by);
    this.close();
  }

  /** What the agent said out loud. */
  said(text: string): void {
    const now = this.deps.now();
    this.agent = [...this.agent.filter((one) => now - one.at < ECHO_MS), { at: now, words: keys(text) }];
  }

  /** One turn at the microphone, over now. */
  turn(heard: HeardTurn): void {
    if (this.state !== 'on') return;
    this.turns = [...this.turns, { turn: ++this.last, ...heard }].slice(-TURNS_KEPT);
    if (!this.many) for (const old of this.waiting().slice(0, -BATCH)) this.pass(old); // one voice so far: the newest are enough
    this.plan();
  }

  /** The call is over: what still waits is asked about once, then everything is freed. */
  end(): void {
    if (this.state !== 'on') { this.free(); return; }
    this.state = 'ending';
    this.cap = this.deps.timers.set(() => this.free(), END_MS);
    this.plan();
  }

  /** Lets go of everything at once. */
  free(): void {
    this.stop();
    this.deps.timers.clear(this.cap);
    this.turns = []; this.rows = []; this.voices = []; this.agent = [];
  }

  // ------------------------------------------------------------------ the text

  private listen(text: string, by: unknown): void {
    if (by !== this.by) { this.close(); this.by = by; } // another session hears now: its text goes on nobody's
    this.tape.grow(text, this.deps.now(), this.written);
  }

  private close(): void {
    this.tape.end();
    this.start = this.written = this.tape.length;
  }

  private write(text: string, from: number, to: number, speaker?: string, early = false): boolean {
    if (!text.trim()) return true;
    const last = this.rows.at(-1);
    const apart = this.many && !(speaker && last?.speaker === speaker);
    const id = this.deps.write(text, { ...(speaker ? { speaker } : {}), ...(early ? { early } : {}), ...(apart ? { apart } : {}) });
    if (!id) return false;
    if (last?.id === id) last.to = to;
    else this.rows = [...this.rows, { id, from, to, ...(speaker ? { speaker } : {}) }].slice(-ROWS_KEPT);
    return true;
  }

  /** Two voices are known: the rows written get theirs, and the open text's lines that are over are written. */
  private lines(): void {
    if (!this.many) return;
    const spans = spansOf(this.tape, this.turns);
    for (const row of this.rows) {
      const speaker = speakerOf(spans, row.from, row.to);
      if (speaker && speaker !== row.speaker) { row.speaker = speaker; this.deps.label(row.id, speaker); }
    }
    for (const cut of readyLines(spansOf(this.tape, this.turns, this.written))) {
      if (!this.write(this.tape.text(cut.from, cut.to), cut.from, cut.to, cut.speaker, true)) break; // it stays with the open text
      this.written = cut.to;
    }
  }

  // ------------------------------------------------------------------ the asking

  private waiting(): Turn[] { return this.turns.filter((turn) => !turn.settled); }

  /** Nobody will be asked about this turn (again). */
  private pass(turn: Turn): void { turn.settled = true; delete turn.pcm; }

  private wake(at: number): void {
    this.timer = this.deps.timers.set(() => { this.timer = undefined; this.plan(); }, Math.max(0, at - this.deps.now()));
  }

  /** Asks when it is time, else sets the clock for it. One request at a time. */
  private plan(): void {
    if (this.busy || this.state === 'off') return;
    this.deps.timers.clear(this.timer);
    const now = this.deps.now();
    const ending = this.state === 'ending';
    const ready: Turn[] = [];
    let next = Infinity;
    let passed = false;
    for (const turn of this.waiting()) {
      if (this.hasWords(turn)) ready.push(turn);
      else if (ending || now - turn.end >= SILENT_MS) { this.pass(turn); passed = true; }
      else next = Math.min(next, turn.end + SILENT_MS);
    }
    if (passed) this.lines(); // a line may have waited for that turn
    const step = ALONE[Math.min(this.asked, ALONE.length - 1)]!;
    if (ready.length && (ending || (now >= this.notBefore && !this.holdMs && (this.many || ready.length >= step.turns || now - ready[0]!.end >= step.ms)))) { this.ask(ready); return; }
    if (ending) { this.free(); return; }
    if (ready.length) next = Math.min(next, Math.max(this.notBefore, now + this.holdMs, this.many || ready.length >= step.turns ? now : ready[0]!.end + step.ms));
    if (next < Infinity) this.wake(next);
  }

  private hasWords(turn: Turn): boolean {
    for (let i = this.tape.length - 1; i >= this.tape.from; i--) {
      const { at } = this.tape.word(i)!;
      if (at < turn.at) return false;
      if (at <= turn.end + SILENT_MS) return true;
    }
    return false;
  }

  private ask(ready: readonly Turn[]): void {
    const fresh = ready.slice(0, BATCH);
    const known = this.voices.flatMap(({ label, samples }) => samples.map((pcm) => ({ label, pcm })));
    const said = this.turns.filter((turn) => turn.speaker && turn.words).slice(-SAID_LAST).map((turn) => ({ label: turn.speaker!, words: turn.words! }));
    const busy = this.busy = new AbortController();
    this.askedAt = this.deps.now();
    const ask = voicesAsk(known, fresh.map((turn) => ({ turn: turn.turn, pcm: turn.pcm! })), said, this.deps.participants());
    void this.deps.ask(ask, busy.signal).catch((): VoicesAnswer => 'failed').then((answer) => {
      if (this.busy !== busy) return; // freed meanwhile
      this.busy = undefined;
      this.answered(fresh, answer);
    });
  }

  private answered(fresh: readonly Turn[], answer: VoicesAnswer): void {
    const said = typeof answer === 'string' ? undefined : parseVoices(answer.text, fresh.map((turn) => turn.turn));
    if (said) {
      this.asked++;
      this.failures = 0;
      this.settle(fresh, said);
    } else if (answer === 'none' || ++this.failures >= FAILURES || this.state === 'ending') {
      this.stop();
      return;
    } else this.notBefore = this.deps.now() + PAUSE_MS * this.failures;
    this.plan();
  }

  private settle(fresh: readonly Turn[], said: readonly VoiceSaid[]): void {
    /** The labels the model was given or gives in this answer → the voice each means. */
    const meant = new Map(this.voices.map((voice) => [low(voice.label), voice]));
    for (const turn of fresh) {
      const { pcm } = turn;
      this.pass(turn);
      const one = said.find((item) => item.turn === turn.turn);
      if (!one) continue;
      turn.words = one.words;
      if (!one.speaker) continue;
      const was = one.was && meant.get(low(one.was));
      if (was && isPlaceholder(was.label)) meant.set(low(one.speaker), this.rename(was, one.speaker, meant));
      const known = meant.get(low(one.speaker));
      const label = known?.label ?? (isPlaceholder(one.speaker) ? nextPlaceholder(this.given) : one.speaker);
      turn.speaker = label;
      const sure = spansOf(this.tape, this.turns).some((span) => span.turn === turn && span.speaker);
      if (known) { if (sure && pcm && known.samples.length < SAMPLES) known.samples.push(pcm); continue; }
      if (!sure || !pcm || this.fromAgent(one.words)) { delete turn.speaker; continue; }
      const voice: Voice = { label, samples: [pcm] };
      this.voices.push(voice);
      this.given.add(label);
      meant.set(low(one.speaker), voice);
    }
    this.many ||= this.voices.length > 1;
    this.lines();
  }

  /** "Speaker 2" turns out to be `name`; when a voice has that name already, both are one. */
  private rename(voice: Voice, name: string, meant: Map<string, Voice>): Voice {
    const from = voice.label;
    const same = this.voices.find((one) => one !== voice && low(one.label) === low(name));
    const to = same ?? voice;
    if (same) {
      this.voices = this.voices.filter((one) => one !== voice);
      for (const [label, one] of meant) if (one === voice) meant.set(label, same);
    } else voice.label = name;
    for (const one of [...this.turns, ...this.rows]) if (one.speaker === from) one.speaker = to.label;
    this.deps.rename(from, to.label);
    return to;
  }

  /** The agent's own words, come back through the microphone. */
  private fromAgent(words: string): boolean {
    const now = this.deps.now();
    const heard = keys(words);
    const spoken = this.agent.filter((one) => now - one.at < ECHO_MS);
    const [mine, theirs] = heard.length < 3 ? [heard, spoken.flatMap((one) => one.words)] : [pairs(heard), spoken.flatMap((one) => pairs(one.words))];
    const all = new Set(theirs);
    return mine.length > 0 && mine.filter((word) => all.has(word)).length >= mine.length * ECHO_SHARE;
  }

  /** No more asking in this call; what was found stays. */
  private stop(): void {
    this.state = 'off';
    this.busy?.abort();
    this.busy = undefined;
    this.deps.timers.clear(this.timer);
    for (const turn of this.turns) this.pass(turn);
    for (const voice of this.voices) voice.samples = [];
  }
}
