// Ordinary Android dictation uses mic.start (dictationMic capability), the Bubble microphone alone.
// The separate "Include phone audio" switch requests mix.start and Android's per-take question.
// Both use mix.started, mix.pcm (base64 PCM16 LE, 16 kHz mono) and mix.stop, scoped to one id.
// Only the existing opt-in mix has a browser microphone callback. Never retry a mic.start.
// The app has one source for the page: a newer start ends the running take there without a word (NativePort.java micStart),
// so this page tells the older take that its microphone went. A recording made in a call uses mic.start as well
// (blocks/ui/take-microphone.ts), so a dictation started meanwhile ends it with what it has instead of leaving it silent.
// Owns: the switch's signal and the native source's lifetime. Never: mixes, encodes or sends audio itself, asks
// Android, or listens to another take's messages.

import { signal } from '@preact/signals';
import { pcm16Samples } from '../../shared/voice/voiced.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { hasNativePort, nativeCan, onNative, sendNative } from '../pwa/native-port.ts';
import type { Microphone } from './microphone.ts';
import { PCM_RATE } from './pcm.ts';
import { noteMicrophone } from './spoken-from.ts';
import { pushToast } from './toasts.ts';

/** The phone's switch as the app last said it. */
export interface PhoneAudioState { on: boolean; available: boolean; title: string; text: string }

/** Null before the app said it (or without the app). */
export const phoneAudio = signal<PhoneAudioState | null>(null);
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  onNative('phoneAudio', (msg) => {
    if (typeof msg.on !== 'boolean' || typeof msg.available !== 'boolean') return;
    phoneAudio.value = { on: msg.on, available: msg.available, title: String(msg.title ?? 'Include phone audio').slice(0, 80), text: String(msg.text ?? '').slice(0, 400) };
  });
  sendNative({ t: 'phoneAudio' });
}

/** The phone's switch for Settings, or null where this page is not the Android app (or the app is too old for it). */
export function usePhoneAudio(): PhoneAudioState | null {
  if (!isAndroidApp()) return null;
  listen();
  return phoneAudio.value;
}

/** Turns the switch on or off; the app answers with the new state. False without a port. */
export function setPhoneAudio(on: boolean): boolean {
  return sendNative({ t: 'phoneAudio', on });
}

/** Whether this page's next dictation take asks the app for the mixed source. */
export function phoneAudioWanted(): boolean {
  if (!isAndroidApp() || !hasNativePort()) return false;
  listen();
  const state = phoneAudio.peek();
  return state?.on === true && state.available;
}

// mic.start is a separate, microphone-only request. A failed native open ends the attempt.
export function nativeDictationMic(): boolean {
  return isAndroidApp() && nativeCan('dictationMic');
}

export type DictationSamples = (samples: Float32Array, rate: number, nativePcm?: Uint8Array) => void;

export function withPhoneAudio(onSamples: DictationSamples, own: () => Promise<Pick<Microphone, 'close'>>, signal: AbortSignal, onLost?: () => void): Promise<Pick<Microphone, 'close'>> {
  if (signal.aborted) return Promise.reject(new Error('Dictation was cancelled.'));
  if (phoneAudioWanted()) return openPhoneMix(onSamples, own, appPort, signal, onLost);
  // Older shells can load this UI without supporting mic.start. Choose once, before asking permission.
  if (!nativeDictationMic()) return own();
  return openPhoneMix(onSamples, undefined, appPort, signal, onLost);
}

/** The app's port as the source uses it (tests: a fake). */
export interface MixPort {
  send(msg: { t: string } & Record<string, unknown>): boolean;
  on(type: string, fn: (msg: Record<string, unknown>) => void): () => void;
  /** One line for the person. */
  notice(line: string): void;
}

const appPort: MixPort = {
  send: sendNative,
  on: onNative,
  notice: (line) => pushToast({ title: 'Phone audio', body: line, tone: 'info' }, 8000),
};
let ids = 0;

/** PCM16 little-endian in base64 as samples in -1..1. */
export function pcmSamples(data: string): Float32Array {
  return pcm16Samples(decodeBlock(data));
}

function decodeBlock(data: string): Uint8Array {
  const bytes = atob(data);
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
  return out;
}

/** How the take that has the app's source now hears that a newer one took it, by port. */
const serving = new WeakMap<MixPort, () => void>();

/** The app's mixed source for one take; `own` opens this page's microphone where the app's could not open. */
export function openPhoneMix(onSamples: DictationSamples, own: (() => Promise<Pick<Microphone, 'close'>>) | undefined, port: MixPort = appPort, signal?: AbortSignal, onLost?: () => void): Promise<Pick<Microphone, 'close'>> {
  const id = `mix-${Date.now().toString(36)}-${++ids}`;
  return new Promise((resolve, reject) => {
    let answered = false;
    let open = true;
    const offs: Array<() => void> = [];
    const abort = () => {
      close();
      reject(new Error('Dictation was cancelled.'));
    };
    const quiet = () => {
      signal?.removeEventListener('abort', abort);
      for (const off of offs.splice(0)) off();
      if (serving.get(port) === taken) serving.delete(port);
    };
    const close = () => {
      if (!open) return;
      open = false;
      quiet();
      port.send({ t: 'mix.stop', id });
    };
    const mine = (type: string, fn: (msg: Record<string, unknown>) => void) => offs.push(port.on(type, (msg) => { if (msg.id === id) fn(msg); }));
    const failed = () => {
      answered = true;
      open = false;
      quiet();
      if (own) own().then(resolve, reject);
      else reject(new Error('The microphone did not open. Check microphone permission.'));
    };
    mine('mix.started', (msg) => {
      if (answered) return;
      answered = true;
      noteMicrophone(typeof msg.mic === 'string' ? msg.mic : undefined); // the app's name for it, never the last take's
      if (typeof msg.problem === 'string' && msg.problem) port.notice(msg.problem);
      resolve({ close });
    });
    mine('mix.failed', () => { if (!answered) failed(); });
    mine('mix.pcm', (msg) => {
      if (!answered || !open || typeof msg.data !== 'string') return;
      const bytes = decodeBlock(msg.data);
      onSamples(pcm16Samples(bytes), PCM_RATE, own ? undefined : bytes);
    });
    mine('mix.alone', (msg) => { if (typeof msg.problem === 'string' && msg.problem) port.notice(msg.problem); });
    const gone = (line: string) => {
      if (!answered) { failed(); return; }
      open = false;
      quiet();
      onLost?.();
      port.notice(line);
    };
    const taken = () => {
      port.send({ t: 'mix.stop', id }); // the app may refuse the newer take before it stops this one's recorder
      gone('Another recording took the microphone.');
    };
    mine('mix.lost', () => gone('Microphone stopped.'));
    signal?.addEventListener('abort', abort);
    serving.get(port)?.();
    serving.set(port, taken);
    if (!port.send({ t: own ? 'mix.start' : 'mic.start', id })) failed();
  });
}
