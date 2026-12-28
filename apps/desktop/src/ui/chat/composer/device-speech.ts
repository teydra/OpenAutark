// One speech output per device page (this window, or the phone page): every reader – the page's voice
// conversation (pwa-conversation.ts) – speaks through its own channel of one queue, so readers take turns
// instead of cutting each other off. A channel's
// cancel stops only its own line and drops its own queued lines. A line cut by something else (the
// browser, the system) counts as finished: its reader is told it is done and the queue moves on – a token
// per line keeps a late "end" of a cut line from finishing the next one. The queue also tells the capture
// whether anything is heard right now (echo guard for every reader, not only the conversation's own).
// The device's own voice reads every line – speechSynthesis, or in the Android app (no voices in its WebView)
// the phone's voice over the native port. 3.1.96: a line no voice here can read sets cannotSpeak (the call screens' one line).
// Owns: the queue, the line tokens, the speaking state, the device-voice engine with the reading
// voice and the device's language. Never: decides what is read or when (the readers do).

import { signal } from '@preact/signals';
import { hasNativePort, onNative, sendNative } from '../../pwa/native-port.ts';
import { settings } from '../../lib/store.ts';
import { deviceStore } from '../call/audio-devices.ts';

export interface SpeechOutput {
  /** Reads `text` aloud; `done` runs once when it finished, failed or was cut by someone else (not after this channel's own cancel). */
  speak(text: string, done: (interrupted?: boolean) => void, starting?: () => void): void;
  /** Stops this channel's line and drops its queued lines (other channels' lines go on). */
  cancel(): void;
}

/** How a channel's lines are read: the system voice picked by name on this device, and the language. */
export interface SpeechReading { voice?: string; language?: string }

/** The platform's speech engine: plays one line, reports its end (finished, failed or cut – once), stops the current one. */
export interface SpeechEngine {
  play(text: string, reading: SpeechReading, ended: (interrupted?: boolean) => void): void;
  stop(): void;
  /** It has a voice here now. The Linux app has none: Electron lists speech-dispatcher's voices only with --enable-speech-dispatcher (checked 07.12.2026, Electron 45). */
  canSpeak?(): boolean;
  /** Calls `listener` when canSpeak may have changed (the system's voices load late: 'voiceschanged'); returns the removal. */
  onVoices?(listener: () => void): () => void;
}

interface Line { channel: number; text: string; reading: () => SpeechReading; done: (interrupted?: boolean) => void; starting?: () => void }

export class DeviceSpeech {
  private readonly engine: SpeechEngine;
  private readonly now: () => number;
  private queue: Line[] = [];
  private current: Line | null = null;
  private quietSince = 0;
  private channels = 0;

  constructor(engine: SpeechEngine, now: () => number = () => Date.now()) {
    this.engine = engine;
    this.now = now;
  }

  /** A new reader's channel; `reading` is asked when each of its lines starts. */
  channel(reading: () => SpeechReading = () => ({})): SpeechOutput {
    const id = ++this.channels;
    return {
      speak: (text, done, starting) => { this.queue.push({ channel: id, text, reading, done, starting }); this.next(); },
      cancel: () => this.cancel(id),
    };
  }

  /** Something is heard now, or stopped less than `tailMs` ago (its tail may still reach the microphone). */
  speaking(tailMs = 0): boolean {
    return this.current !== null || this.now() < this.quietSince + tailMs;
  }

  private next(): void {
    if (this.current) return;
    const line = this.queue.shift();
    if (!line) return;
    this.current = line;
    let reading: SpeechReading = {};
    try { reading = line.reading(); } catch { reading = {}; }
    line.starting?.();
    if (this.current === line) this.engine.play(line.text, reading, (interrupted) => this.ended(line, interrupted));
  }

  private ended(line: Line, interrupted?: boolean): void {
    if (this.current !== line) return; // a line this queue already cut or finished
    this.current = null;
    this.quietSince = this.now();
    try { line.done(interrupted); } finally { this.next(); }
  }

  private cancel(channel: number): void {
    this.queue = this.queue.filter((line) => line.channel !== channel);
    if (this.current?.channel !== channel) return;
    this.current = null; // its late end is ignored (token), its done never runs
    this.quietSince = this.now();
    this.engine.stop();
    this.next();
  }
}

/** This page's speechSynthesis, asked at each use; undefined where it cannot read a line. */
const synthesis = () => (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined' ? speechSynthesis : undefined);

/** No speechSynthesis here or one without voices (Android's WebView), but the Android app's port: the phone's own voice. */
export function phoneVoice(): boolean {
  if (!hasNativePort()) return false;
  try { return (synthesis()?.getVoices().length ?? 0) === 0; } catch { return true; }
}

let phoneLines = 0;

/** 3.1.96: the one line the call screens show while this page found no voice for a line. */
export const CANNOT_SPEAK = 'Can’t speak here – answers show as text';
/** A line found no voice here (this device has none): true until a line is read aloud again. */
export const cannotSpeak = signal(false);

/**
 * speechSynthesis with the reading voice and the device's language. In the Android app, whose WebView reads nothing,
 * the line goes to the phone's own voice over the native port (`speak {id, text, lang}` → PhoneSpeech.java, its end
 * comes back as `speechDone {id}`; stop sends `stopSpeech`).
 */
export function synthesisEngine(): SpeechEngine {
  let phoneLine: (() => void) | null = null; // unsubscribes the current phone line's end
  const canSpeak = () => {
    if (hasNativePort()) return true; // the phone's own voice
    try { return (synthesis()?.getVoices().length ?? 0) > 0; } catch { return false; }
  };
  try { synthesis()?.getVoices(); } catch { /* Chromium loads its voice list on the first ask; 'voiceschanged' says when */ }
  return {
    canSpeak,
    onVoices(listener) {
      const engine = synthesis();
      if (!engine?.addEventListener) return () => {};
      engine.addEventListener('voiceschanged', listener);
      return () => engine.removeEventListener('voiceschanged', listener);
    },
    play(text, reading, ended) {
      if (text.trim()) cannotSpeak.value = !canSpeak();
      if (text.trim() && phoneVoice()) {
        const id = `line-${++phoneLines}`;
        const off = onNative('speechDone', (msg) => { if (msg.id !== id) return; off(); if (phoneLine === off) phoneLine = null; ended(); });
        phoneLine = off;
        if (!sendNative({ t: 'speak', id, text, ...(reading.language ? { lang: reading.language } : {}) })) { off(); phoneLine = null; ended(); }
        return;
      }
      const engine = synthesis();
      if (!engine || !text.trim()) { ended(); return; }
      const utterance = new SpeechSynthesisUtterance(text);
      if (reading.language) utterance.lang = reading.language;
      const chosen = reading.voice ? engine.getVoices().find((entry) => entry.name === reading.voice) : undefined;
      if (chosen) { utterance.voice = chosen; utterance.lang = chosen.lang; }
      utterance.onend = () => ended();
      // Failed, interrupted or canceled: the line is over either way (DeviceSpeech ignores the end of a line it cut itself).
      utterance.onerror = (event) => ended(event.error === 'interrupted' || event.error === 'canceled');
      try { engine.speak(utterance); } catch { ended(); }
    },
    stop() {
      if (phoneLine) { phoneLine(); phoneLine = null; sendNative({ t: 'stopSpeech' }); }
      synthesis()?.cancel();
    },
  };
}

/** localStorage: the voice picked on this device ('' or absent = "Default"). */
const READING_VOICE_KEY = 'autark.readingVoice';
const storedVoice = (): string => { try { return deviceStore()?.getItem(READING_VOICE_KEY) ?? ''; } catch { return ''; } };
const ownVoice = signal(storedVoice());

/** 08.12.2026: the reading voice belongs to the device that speaks it – its own pick, else its default. */
export function readingVoice(): string | undefined {
  return ownVoice.value || undefined;
}

export function pickReadingVoice(name: string): void {
  ownVoice.value = name;
  try { deviceStore()?.setItem(READING_VOICE_KEY, name); } catch { /* storage may be blocked: this page only */ }
}

const readingFromSettings = (): SpeechReading => ({ voice: readingVoice(), language: navigator.language });

/** This page's one speech output (the device's own voice). */
export const deviceSpeech = new DeviceSpeech(synthesisEngine());

/** A reader's channel of this page's speech output (reading voice and language from Settings by default). */
export function browserSpeech(reading: () => SpeechReading = readingFromSettings): SpeechOutput {
  return deviceSpeech.channel(reading);
}
