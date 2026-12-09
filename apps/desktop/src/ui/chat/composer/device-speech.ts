// One speech output per device page (this window, or the phone page): every reader – the page's voice
// conversation (pwa-conversation.ts) – speaks through its own channel of one queue, so readers take turns
// instead of cutting each other off. A channel's
// cancel stops only its own line and drops its own queued lines. A line cut by something else (the
// browser, the system) counts as finished: its reader is told it is done and the queue moves on – a token
// per line keeps a late "end" of a cut line from finishing the next one. The queue also tells the capture
// whether anything is heard right now (echo guard for every reader, not only the conversation's own): a line the
// PC's voice is still making – before its first sentence and between sentences – is not.
// B-047 D14 / VOICE 19.11.2026: with voice.speak allowed here, a line is read by the PC's own voice model – whichever
// it has; the person chose none and gets it anyway (runtime/voice/local/service.ts fetches one by itself), only a
// system voice picked by name on this device (readingVoice) keeps the device's voice – split into sentences, each one
// asked of voice.speak while the one before plays (Web Audio), so speaking starts after the first sentence. This
// device's own voice reads whatever the PC's voice cannot – speechSynthesis, or in the Android app (no voices in its
// WebView) the phone's voice over the native port: a refused call (no voice on the PC yet: the next REST_MS of lines
// go straight to the device's voice), audio output not allowed yet, and a sentence that is not here LATE_MS after it
// is due (a slow link or a busy PC: the device's voice reads the rest of that line at once, the call never stalls).
// 3.1.96: only where this device has a voice (a desktop without system voices has none) and only once the PC's voice is warm
// (its model loads with a cold voice's first sentence); a line no voice here can read sets cannotSpeak (the call screens' one line).
// Owns: the queue, the line tokens, the speaking state, the device-voice engine with the reading
// voice and profile language, and the local voice engine in front of it. Never: decides what
// is read or when (the readers do).

import { signal } from '@preact/signals';
import { LOCAL_MODEL_IDLE_MS } from '../../../shared/voice/local-model.ts';
import type { VoiceSettings } from '../../../shared/model/system.ts';
import { SPEAKER_NUMBER, type SpokenAudio } from '../../../shared/model/local-speech-models.ts';
import { pcm16Samples } from '../../../shared/voice/wav.ts';
import { hasNativePort, onNative, sendNative } from '../../pwa/native-port.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { settings } from '../../lib/store.ts';
import { deviceStore } from '../call/audio-devices.ts';

export interface SpeechOutput {
  /** Reads `text` aloud; `done` runs once when it finished, failed or was cut by someone else (not after this channel's own cancel). */
  speak(text: string, done: () => void): void;
  /** Stops this channel's line and drops its queued lines (other channels' lines go on). */
  cancel(): void;
  /** `text` is read next: a voice that has to make its sound starts now, while the line before plays. */
  ahead?(text: string): void;
  /** A call starts: the voice gets ready (its model loads; a missing one is fetched) before the first answer. */
  warm?(): void;
}

/** How a channel's lines are read. */
export interface SpeechReading { voice?: Pick<VoiceSettings, 'ttsVoice'>; language?: string }

/** The platform's speech engine: plays one line, reports its end (finished, failed or cut – once), stops the current one. */
export interface SpeechEngine {
  /** `sound`: an engine whose line has silent stretches (the PC's voice making a sentence) says when it starts and stops to sound; one that never says is heard from play to end. */
  play(text: string, reading: SpeechReading, ended: () => void, sound?: (on: boolean) => void): void;
  stop(): void;
  /** SpeechOutput.ahead and warm, for an engine that makes its sound before it plays it. */
  ahead?(text: string, reading: SpeechReading): void;
  warm?(reading: SpeechReading): void;
  /** It has a voice here now (missing: yes). The Linux app has none: Electron lists speech-dispatcher's voices only with --enable-speech-dispatcher (checked 07.12.2026, Electron 45). */
  canSpeak?(): boolean;
  /** Calls `listener` when canSpeak may have changed (the system's voices load late: 'voiceschanged'); returns the removal. */
  onVoices?(listener: () => void): () => void;
}

interface Line { channel: number; text: string; reading: () => SpeechReading; done: () => void }

export class DeviceSpeech {
  private readonly engine: SpeechEngine;
  private readonly now: () => number;
  private queue: Line[] = [];
  private current: Line | null = null;
  private quietSince = 0;
  private sounds: boolean | undefined; // the current line, as its engine says (undefined: it does not – heard throughout)
  private channels = 0;

  constructor(engine: SpeechEngine, now: () => number = () => Date.now()) {
    this.engine = engine;
    this.now = now;
  }

  /** A new reader's channel; `reading` is asked when each of its lines starts. */
  channel(reading: () => SpeechReading = () => ({})): SpeechOutput {
    const id = ++this.channels;
    return {
      speak: (text, done) => { this.queue.push({ channel: id, text, reading, done }); this.next(); },
      cancel: () => this.cancel(id),
      ahead: (text) => this.engine.ahead?.(text, reading()),
      warm: () => this.engine.warm?.(reading()),
    };
  }

  /** Something is heard now, or stopped less than `tailMs` ago (its tail may still reach the microphone). */
  speaking(tailMs = 0): boolean {
    return (this.current !== null && this.sounds !== false) || this.now() < this.quietSince + tailMs;
  }

  private sound(line: Line, on: boolean): void {
    if (this.current !== line) return;
    if (!on && this.sounds) this.quietSince = this.now(); // the tail runs from here
    this.sounds = on;
  }

  private next(): void {
    if (this.current) return;
    const line = this.queue.shift();
    if (!line) return;
    this.current = line;
    this.sounds = undefined;
    let reading: SpeechReading = {};
    try { reading = line.reading(); } catch { reading = {}; }
    this.engine.play(line.text, reading, () => this.ended(line), (on) => this.sound(line, on));
  }

  private ended(line: Line): void {
    if (this.current !== line) return; // a line this queue already cut or finished
    this.current = null;
    if (this.sounds !== false) this.quietSince = this.now();
    try { line.done(); } finally { this.next(); }
  }

  private cancel(channel: number): void {
    this.queue = this.queue.filter((line) => line.channel !== channel);
    if (this.current?.channel !== channel) return;
    this.current = null; // its late end is ignored (token), its done never runs
    if (this.sounds !== false) this.quietSince = this.now();
    this.engine.stop();
    this.next();
  }
}

/** No speechSynthesis here or one without voices (Android's WebView), but the Android app's port: the phone's own voice. */
export function phoneVoice(): boolean {
  if (!hasNativePort()) return false;
  if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return true;
  try { return speechSynthesis.getVoices().length === 0; } catch { return true; }
}

let phoneLines = 0;

/**
 * speechSynthesis with the reading voice and the profile language. In the Android app, whose WebView reads nothing,
 * the line goes to the phone's own voice over the native port (`speak {id, text, lang}` → PhoneSpeech.java, its end
 * comes back as `speechDone {id}`; stop sends `stopSpeech`).
 */
export function synthesisEngine(): SpeechEngine {
  let phoneLine: (() => void) | null = null; // unsubscribes the current phone line's end
  const synthesis = () => (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined' ? speechSynthesis : undefined);
  try { synthesis()?.getVoices(); } catch { /* Chromium loads its voice list on the first ask; 'voiceschanged' says when */ }
  return {
    canSpeak() {
      if (hasNativePort()) return true; // the phone's own voice
      try { return (synthesis()?.getVoices().length ?? 0) > 0; } catch { return false; }
    },
    onVoices(listener) {
      const engine = synthesis();
      if (!engine?.addEventListener) return () => {};
      engine.addEventListener('voiceschanged', listener);
      return () => engine.removeEventListener('voiceschanged', listener);
    },
    play(text, reading, ended) {
      if (text.trim() && phoneVoice()) {
        const id = `line-${++phoneLines}`;
        const off = onNative('speechDone', (msg) => { if (msg.id !== id) return; off(); if (phoneLine === off) phoneLine = null; ended(); });
        phoneLine = off;
        if (!sendNative({ t: 'speak', id, text, ...(reading.language ? { lang: reading.language } : {}) })) { off(); phoneLine = null; ended(); }
        return;
      }
      if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined' || !text.trim()) { ended(); return; }
      const utterance = new SpeechSynthesisUtterance(text);
      if (reading.language) utterance.lang = reading.language;
      const wanted = reading.voice?.ttsVoice;
      const chosen = wanted ? speechSynthesis.getVoices().find((entry) => entry.name === wanted) : undefined;
      if (chosen) { utterance.voice = chosen; utterance.lang = chosen.lang; }
      utterance.onend = () => ended();
      // Failed, interrupted or canceled: the line is over either way (DeviceSpeech ignores the end of a line it cut itself).
      utterance.onerror = () => ended();
      try { speechSynthesis.speak(utterance); } catch { ended(); }
    },
    stop() {
      if (phoneLine) { phoneLine(); phoneLine = null; sendNative({ t: 'stopSpeech' }); }
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    },
  };
}

/** A sentence of the PC's warm voice not here this long after it is due: the device's voice – when it has one – reads the rest of the line. */
export const LATE_MS = 1_500;
/** After a refused voice.speak the device's voice – when it has one – reads this long without asking the PC (no voice there yet, or it fails). */
export const REST_MS = 60_000;
/**
 * The PC's voice is warm this long after its last sentence arrived: the runtime unloads an unused voice model after 5 min
 * (shared/voice/local-model.ts, the runtime's unload time). A cold voice loads its model with the next sentence, so that sentence waits
 * for it – the device's voice never takes over for a model that is loading.
 */
export const WARM_MS = LOCAL_MODEL_IDLE_MS;

/** 3.1.96: the one line the call screens show while this page found no voice for a line. */
export const CANNOT_SPEAK = 'Can’t speak here – answers show as text';
/** A line found no voice here (the PC's voice failed and this device has none): true until a line is read aloud again. */
export const cannotSpeak = signal(false);

/** Longest sentence sent to voice.speak at once (a longer one is cut at a space). */
export const MAX_SENTENCE = 400;
/** Pieces shorter than this join the next sentence (one word alone sounds clipped). */
const MIN_SENTENCE = 24;

/**
 * A sentence longer than this is asked clause by clause: the PC's voice needs about as long to make a piece as to say it
 * (~65 ms a character on the reference PC), so a long sentence was silence until all of it was made.
 */
const CLAUSE_CHARS = 90;

/** A long sentence in pieces of whole clauses, each about CLAUSE_CHARS at most and none a scrap. */
function clauses(sentence: string): string[] {
  if (sentence.length <= CLAUSE_CHARS) return [sentence];
  const out: string[] = [];
  let piece = '';
  for (const clause of sentence.split(/(?<=[,;:])\s+/)) {
    if (piece.length >= MIN_SENTENCE && piece.length + 1 + clause.length > CLAUSE_CHARS) { out.push(piece); piece = clause; } else piece = piece ? `${piece} ${clause}` : clause;
  }
  if (out.length && piece.length < MIN_SENTENCE) out.push(`${out.pop()!} ${piece}`); else out.push(piece);
  return out;
}

/** A line as the local voice reads it: sentences (after . ! ? … and line breaks), short pieces joined, long ones by clause, ≤ MAX_SENTENCE each. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let carry = '';
  const push = (piece: string) => {
    for (let rest = piece; rest;) {
      if (rest.length <= MAX_SENTENCE) { out.push(rest); return; }
      const space = rest.lastIndexOf(' ', MAX_SENTENCE);
      const at = space > MAX_SENTENCE / 2 ? space : MAX_SENTENCE;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
  };
  for (const part of text.split(/(?<=[.!?…])\s+|\n+/).map((piece) => piece.trim()).filter(Boolean)) {
    const joined = carry ? `${carry} ${part}` : part;
    if (joined.length < MIN_SENTENCE) { carry = joined; continue; }
    carry = '';
    for (const piece of clauses(joined)) push(piece);
  }
  if (carry) push(carry);
  return out;
}

/** What the local voice engine needs of its page (fakes in tests). */
export interface LocalVoiceDeps {
  /** A local voice is chosen on the PC and this page may call voice.speak. */
  active(): boolean;
  speak(params: { text: string; voice?: string; language?: string }): Promise<SpokenAudio>;
  /** Plays PCM floats; `ended` runs once when they finished; resolves to the stop (rejects when audio cannot play here). */
  play(samples: Float32Array, rate: number, ended: () => void): Promise<() => void>;
  /** Opens the audio output while the reader's tap is still current (a phone allows audio only then). */
  prepare?(): void;
  now?(): number;
  /** A line went to a voice (true) or found none here – it stays text (false). */
  heard?(spoken: boolean): void;
}

const unbase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

/**
 * The PC's local voice in front of `fallback`: sentence by sentence through voice.speak (the next one is
 * asked while the current one plays); a failed call or playback, or a sentence of the warm voice later than `lateMs`
 * after it is due, hands the rest of the line to `fallback`; a failed call also rests the PC's voice for REST_MS.
 * 3.1.96 (Sara: calls were mute on a PC without system voices): all of that only while `fallback` can speak here – else
 * the PC's voice is waited for, however slow, and the voices that load late ('voiceschanged') count from then on; a
 * cold voice's sentence (WARM_MS) is waited for too. A line no voice here can read ends at once with `heard(false)`.
 */
export function localVoiceEngine(deps: LocalVoiceDeps, fallback: SpeechEngine, timing: { lateMs?: number; restMs?: number } = {}): SpeechEngine {
  /** `more`: it still has sentences to ask; `after` runs once it asked the last. */
  let line: { cut: boolean; stop: () => void; more?: boolean; after?: () => void } | null = null;
  let restUntil = 0;
  let warmUntil = 0; // the PC's voice answered lately: its model is loaded
  const now = () => deps.now?.() ?? Date.now();
  const lateMs = timing.lateMs ?? LATE_MS;
  const fallbackSpeaks = () => { try { return fallback.canSpeak?.() ?? true; } catch { return false; } };
  const heard = (spoken: boolean) => { try { deps.heard?.(spoken); } catch { /* the screen's state only */ } };
  /** The device's voice reads `text` – or, with none here, the line ends unread (it stays text). */
  const handOver = (text: string, reading: SpeechReading, done: () => void) => {
    if (text.trim()) {
      if (!fallbackSpeaks()) { heard(false); done(); return; }
      heard(true);
    }
    fallback.play(text, reading, done);
  };
  const params = (text: string, reading: SpeechReading) => {
    const speaker = reading.voice?.ttsVoice;
    return { text, ...(speaker && SPEAKER_NUMBER.test(speaker) ? { voice: speaker } : {}), ...(reading.language ? { language: reading.language } : {}) };
  };
  /** First sentences of lines still waiting to play (ahead), by what was asked. */
  const made = new Map<string, Promise<SpokenAudio>>();
  const request = (asked: ReturnType<typeof params>) => {
    const key = JSON.stringify(asked);
    const ready = made.get(key);
    made.delete(key);
    return ready ?? deps.speak(asked);
  };
  const usable = () => now() >= restUntil && deps.active();
  return {
    ahead(text, reading) {
      const first = usable() ? sentences(text)[0] : undefined;
      if (!first) return;
      const asked = params(first, reading);
      const key = JSON.stringify(asked);
      const make = () => {
        if (made.has(key)) return;
        const job = deps.speak(asked);
        made.set(key, job);
        job.catch(() => made.delete(key)); // the line asks again when its turn comes
        if (made.size > 2) made.delete(made.keys().next().value!);
      };
      // The PC makes one sentence at a time: the line being read asks all of its own first, or it would wait behind this one.
      if (line?.more && !line.cut) line.after = make; else make();
    },
    // A loaded model is nothing to wait for; what comes back is dropped, and a failure says nothing – the first line does.
    warm(reading) {
      if (usable() && now() >= warmUntil) deps.speak(params('Ok.', reading)).catch(() => undefined);
    },
    play(text, reading, ended, sound) {
      if (!text.trim() || now() < restUntil || !deps.active()) { line = { cut: false, stop: () => fallback.stop() }; handOver(text, reading, ended); return; }
      // The output is first opened in the call's tap (conversation-audio.ts primeSpeech); this is the second chance
      // for a reader without one – a reply arrives long after any tap, so on a phone this alone may stay suspended.
      try { deps.prepare?.(); } catch { /* play() says whether audio can play */ }
      const mine: NonNullable<typeof line> = { cut: false, stop: () => {} };
      line = mine;
      sound?.(false); // nothing sounds until a sentence is here
      let finished = false;
      const finish = () => { if (!finished && !mine.cut) { finished = true; ended(); } };
      const parts = sentences(text);
      const ask = (index: number) => request(params(parts[index], reading));
      const rest = (index: number) => { // the fallback reads what the local voice did not
        if (mine.cut) return;
        mine.stop = () => fallback.stop();
        if (fallbackSpeaks()) sound?.(true);
        handOver(parts.slice(index).join(' '), reading, finish);
      };
      if (!parts.length) { finish(); return; }
      let pending = ask(0);
      pending.catch(() => undefined); // a late sentence's failure is nobody's
      mine.more = parts.length > 1;
      const step = async (index: number): Promise<void> => {
        let audio: SpokenAudio | 'late';
        let timer: ReturnType<typeof setTimeout> | undefined;
        let offVoices: (() => void) | undefined;
        // Late only for a warm voice and while the device's voice can take over (voices that load meanwhile count at once).
        const late = new Promise<'late'>((resolve) => {
          if (now() >= warmUntil) return; // cold: the model loads with this sentence – wait for it (a failure still hands over)
          const due = () => { if (fallbackSpeaks()) resolve('late'); };
          timer = setTimeout(() => { due(); offVoices = fallback.onVoices?.(due); }, lateMs);
        });
        try {
          audio = await Promise.race([pending, late]);
        } catch {
          warmUntil = 0;
          if (fallbackSpeaks()) restUntil = now() + (timing.restMs ?? REST_MS); // with no voice here, the next line asks the PC again
          rest(index);
          return;
        } finally { clearTimeout(timer); offVoices?.(); }
        if (audio !== 'late') warmUntil = now() + WARM_MS;
        if (mine.cut) return;
        if (audio === 'late') { rest(index); return; }
        if (index + 1 < parts.length) { pending = ask(index + 1); pending.catch(() => undefined); }
        if (mine.more && index + 2 >= parts.length) { mine.more = false; mine.after?.(); }
        const next = () => { if (mine.cut) return; sound?.(false); if (index + 1 < parts.length) void step(index + 1); else finish(); };
        if (!audio.audio || !audio.sampleRate) { next(); return; }
        sound?.(true); // before play(): the guard is up when the first sample leaves
        try { mine.stop = await deps.play(pcm16Samples(unbase64(audio.audio)), audio.sampleRate, next); } catch { rest(index); return; }
        heard(true);
        if (mine.cut) mine.stop();
      };
      void step(0);
    },
    stop() {
      made.clear();
      const current = line;
      line = null;
      if (!current) return;
      current.cut = true;
      current.stop();
    },
  };
}

let output: AudioContext | null = null;

/** Makes and resumes this page's audio output – call it inside a tap where a phone allows audio only then. */
export function prepareLocalVoice(): void {
  try { output ??= new AudioContext(); void output.resume().catch(() => undefined); } catch { output = null; }
}

/** A system voice picked by name is the person's choice of the device's voice (a number picks a speaker of the PC's voice). */
export const systemVoicePicked = (ttsVoice: string | null | undefined): boolean => Boolean(ttsVoice) && !SPEAKER_NUMBER.test(ttsVoice ?? '');

/** localStorage: the voice picked on this device ('' or absent = "Default"). */
const READING_VOICE_KEY = 'autark.readingVoice';
const storedVoice = (): string => { try { return deviceStore()?.getItem(READING_VOICE_KEY) ?? ''; } catch { return ''; } };
const ownVoice = signal(storedVoice());

/**
 * 08.12.2026: the reading voice belongs to the device that speaks it – its own pick, else its default. A system voice name
 * comes only from here; the shared voice.ttsVoice gives only the speaker of the PC's voice, which the PC speaks.
 */
export function readingVoice(): string | undefined {
  if (ownVoice.value) return ownVoice.value;
  const speaker = settings.value?.voice?.ttsVoice;
  return speaker && SPEAKER_NUMBER.test(speaker) ? speaker : undefined;
}

export function pickReadingVoice(name: string): void {
  ownVoice.value = name;
  try { deviceStore()?.setItem(READING_VOICE_KEY, name); } catch { /* storage may be blocked: this page only */ }
}

const browserLocalVoice: LocalVoiceDeps = {
  active: () => can('voice.speak') && !systemVoicePicked(readingVoice()),
  speak: (params) => rpc.call('voice.speak', params),
  prepare: () => prepareLocalVoice(),
  heard: (spoken) => { cannotSpeak.value = !spoken; },
  async play(samples, rate, ended) {
    output ??= new AudioContext();
    if (output.state === 'suspended') await Promise.race([output.resume(), new Promise((resolve) => setTimeout(resolve, 500))]);
    if (output.state !== 'running') throw new Error('audio output is not allowed yet');
    const buffer = output.createBuffer(1, samples.length, rate);
    buffer.getChannelData(0).set(samples);
    const source = output.createBufferSource();
    source.buffer = buffer;
    source.connect(output.destination);
    let done = false;
    source.onended = () => { if (!done) { done = true; ended(); } };
    source.start();
    return () => { done = true; source.onended = null; try { source.stop(); } catch { /* already over */ } };
  },
};

const readingFromSettings = (): SpeechReading => ({ voice: { ttsVoice: readingVoice() }, language: settings.value?.profile.language });

/** This page's one speech output (the PC's voice, else the device's own). */
export const deviceSpeech = new DeviceSpeech(localVoiceEngine(browserLocalVoice, synthesisEngine()));

/** A reader's channel of this page's speech output (reading voice and language from Settings by default). */
export function browserSpeech(reading: () => SpeechReading = readingFromSettings): SpeechOutput {
  return deviceSpeech.channel(reading);
}
