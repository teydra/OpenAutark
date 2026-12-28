// Who spoke at one microphone while a voice runs that cannot say it (GPT-Live over WebRTC; findings of 22.12.2026). The window
// sends the microphone's turns, the voice the words as one growing text; a hearing model says whose each turn is (voices.ts),
// turn-lines.ts lays both over each other. Once two voices are known, every line carries its voice, and a text that people keep
// open for minutes is written line by line as the voice changes ("early" lines).
// One voice alone costs next to nothing and changes nothing: its turns are asked about in a few small batches, its lines stay
// as they are, without a label. What cannot be asked (no plan login that hears, three failures in a row) stays silent for good.
// The agent's own voice out of a loudspeaker is nobody: a new voice counts only when the live voice wrote its words down as the
// person's, and they are not what the agent just said. The second voice changes the whole call, so it is asked about twice.
// Owns: one call's turns, voices and the order of asking – in memory only, gone with the call. Never: a stored line itself or
// the request (mic-turns.ts gives both), a word or a sound in the log.

import type { Timers } from '../../flow/timers.ts';
import { isPlaceholder, nextPlaceholder } from '../../../shared/voice/speaker.ts';
import { holdsPiece } from '../../../shared/voice/conversation-parts.ts';
import { HeardTape, linesOf, readyLines, saidOf, speakerOf, spansOf, wordKey, type LineCut, type MicTurn, type SaidTime } from '../../../shared/voice/turn-lines.ts';
import { parseVoices, voicesAsk, type VoicesAnswer, type VoicesAsk, type VoiceSaid } from '../../../shared/voice/voices.ts';

/**
 * `said`: when `speaker` said it. `early`: the live text it stands in still goes on. `apart`: never onto the line before
 * (another voice, or an unknown one).
 */
export interface HeardLine { speaker?: string; said?: SaidTime; early?: boolean; apart?: boolean }

export interface TurnSpeakersDeps {
  now(): number;
  timers: Timers;
  ask(ask: VoicesAsk, signal: AbortSignal): Promise<VoicesAnswer>;
  /** Stores a line; the id of the row that holds it, undefined when it was not stored. */
  write(text: string, line: HeardLine): string | undefined;
  label(rowId: string, speaker: string, said?: SaidTime): void;
  rename(placeholder: string, name: string): void;
  /** Who is in the call, as text. */
  participants(): string;
  /** Something broke in here: from now on this call's lines stay without voices. */
  failed(error: unknown): void;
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

/** `doubt`: an answer heard the call's second voice in it; another one has to say so too. */
type Turn = MicTurn & { pcm?: Uint8Array; doubt?: boolean };
type Row = LineCut & { id: string };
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
  /** The voices that answer right now. */
  private readonly answering = new Set<unknown>();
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
  get holdMs(): number { return this.many || this.doubted || this.asked < SETTLED_ASKS ? 0 : Math.max(0, this.askedAt + REST_MS - this.deps.now()); }

  /** The open text as far as it is known; `by`: the session that hears. Returns what of it stands in no line yet. */
  partial(text: string, by?: unknown): string {
    try {
      this.listen(text, by);
      if (this.many) this.plan();
      return this.rest(text);
    } catch (error) { this.broke(error); return text; }
  }

  private rest(text: string): string { return this.written === this.start ? text : this.tape.text(this.written, this.tape.length); }

  /** The text is over: what is not written yet becomes its line, or one line per voice. Returns that rest. */
  final(text: string, by?: unknown): string {
    let rest = text;
    try {
      this.listen(text, by);
      rest = this.rest(text);
      this.finish(text);
    } catch (error) { // who spoke is an extra: the words are kept in any case
      this.broke(error);
      this.deps.write(rest, {});
    }
    this.close();
    return rest;
  }

  private finish(text: string): void {
    const to = this.tape.length;
    const apart = this.many && this.state !== 'off';
    const spans = this.many ? spansOf(this.tape, this.turns, this.written) : [];
    const speaker = speakerOf(spans, this.written, to);
    const said = saidOf(spans, this.written, to);
    const cuts = apart ? linesOf(spans) : [{ from: this.written, to, ...(speaker ? { speaker } : {}), ...(said ? { said } : {}) }];
    if (this.written === this.start && cuts.length <= 1) this.write(text, { ...cuts[0], from: this.start, to });
    else for (const cut of cuts) this.write(this.tape.text(cut.from, cut.to), cut);
  }

  /** The text is over and no line (an account's name read out loud). */
  drop(text: string, by?: unknown): void {
    try { this.listen(text, by); } catch (error) { this.broke(error); }
    this.close();
  }

  /** What the agent said out loud. */
  said(text: string): void {
    const now = this.deps.now();
    this.agent = [...this.agent.filter((one) => now - one.at < ECHO_MS), { at: now, words: keys(text) }];
  }

  /** More than one person spoke at this microphone; stays so for the rest of the call. */
  get several(): boolean { return this.many; }

  /** Whether these words may stand for the one person at this microphone: no second voice is known, and the agent did not just say them or a part of them. */
  alone(words: string): boolean { return !this.many && !this.fromAgent(words) && !this.holdsAgent(words); }

  /** The voice of `by` begins or ends an answer. */
  talks(by: unknown, on: boolean): void { if (on) this.answering.add(by); else this.answering.delete(by); }
  /** An agent's voice answers: what the microphone hears meanwhile may be that voice, and its words are known only afterwards (said). */
  get talking(): boolean { return this.answering.size > 0; }

  /** One turn at the microphone, over now. */
  turn(heard: HeardTurn): void {
    if (this.state !== 'on') return;
    this.turns = [...this.turns, { turn: ++this.last, ...heard }].slice(-TURNS_KEPT);
    if (!this.many) for (const old of this.waiting().filter((one) => !one.doubt).slice(0, -BATCH)) this.pass(old); // one voice so far: the newest are enough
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
    this.turns = []; this.rows = []; this.voices = []; this.agent = []; this.answering.clear();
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

  private write(text: string, cut: LineCut, early = false): boolean {
    if (!text.trim()) return true;
    const { speaker, said, to } = cut;
    const last = this.rows.at(-1);
    const apart = this.many && !(speaker && last?.speaker === speaker);
    const id = this.deps.write(text, { ...(speaker ? { speaker } : {}), ...(said ? { said } : {}), ...(early ? { early } : {}), ...(apart ? { apart } : {}) });
    if (!id) return false;
    if (last?.id !== id) { this.rows = [...this.rows, { ...cut, id }].slice(-ROWS_KEPT); return true; }
    last.to = to;
    if (speaker && said) { // the row goes on, and its time with it
      last.said = { from: last.said?.from ?? said.from, to: said.to };
      this.deps.label(id, speaker, last.said);
    }
    return true;
  }

  /** Two voices are known: the rows written get theirs, and the open text's lines that are over are written. */
  private lines(): void {
    if (!this.many) return;
    const spans = spansOf(this.tape, this.turns);
    for (const row of this.rows) {
      const speaker = speakerOf(spans, row.from, row.to);
      if (!speaker || speaker === row.speaker) continue;
      const said = saidOf(spans, row.from, row.to);
      Object.assign(row, { speaker, said });
      this.deps.label(row.id, speaker, said);
    }
    for (const cut of readyLines(spansOf(this.tape, this.turns, this.written))) {
      if (!this.write(this.tape.text(cut.from, cut.to), cut, true)) break; // it stays with the open text
      this.written = cut.to;
    }
  }

  // ------------------------------------------------------------------ the asking

  private waiting(): Turn[] { return this.turns.filter((turn) => !turn.settled); }
  private get doubted(): boolean { return this.turns.some((turn) => turn.doubt && !turn.settled); }

  /** Nobody will be asked about this turn (again). */
  private pass(turn: Turn): void { turn.settled = true; delete turn.pcm; }

  private wake(at: number): void {
    this.timer = this.deps.timers.set(() => { this.timer = undefined; this.plan(); }, Math.max(0, at - this.deps.now()));
  }

  /** Runs from timers and answers too: what breaks in it ends the asking, never the runtime. */
  private plan(): void { try { this.look(); } catch (error) { this.broke(error); } }

  private broke(error: unknown): void {
    if (this.state !== 'off') this.deps.failed(error);
    this.stop();
  }

  /** Asks when it is time, else sets the clock for it. One request at a time. */
  private look(): void {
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
    const enough = this.many || this.doubted || ready.length >= step.turns;
    if (ready.length && (ending || (now >= this.notBefore && !this.holdMs && (enough || now - ready[0]!.end >= step.ms)))) { this.ask(ready); return; }
    if (ending) { this.free(); return; }
    if (ready.length) next = Math.min(next, Math.max(this.notBefore, now + this.holdMs, enough ? now : ready[0]!.end + step.ms));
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
      try { this.answered(fresh, answer); } catch (error) { this.broke(error); }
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
      if (!this.many && this.voices.length === 1 && !turn.doubt) { // one odd turn of the same voice would split the whole call
        delete turn.speaker;
        Object.assign(turn, { doubt: true, settled: false, pcm });
        continue;
      }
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

  /** A piece of what the agent just said stands in these words: its voice and the person's in one line. */
  private holdsAgent(words: string): boolean {
    const now = this.deps.now();
    return holdsPiece(keys(words).join(' '), this.agent.filter((one) => now - one.at < ECHO_MS).map((one) => one.words.join(' ')));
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
