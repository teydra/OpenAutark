// "Include phone audio" (28.11.2026, task_ce8270pp: "Transkribieren nimmt alles auf – Mikrofon plus Ton anderer Apps,
// z. B. YouTube, auch wenn man die App wechselt; kein Anrufmodus"): inside the Android app a dictation take may hear the
// microphone together with other apps' sound. The app mixes both itself (apps/android phoneuse/MixedMic, after Android's
// question for this take – asked at the take's start, never when the switch goes on) and hands the mix here as ONE
// source, so lib/dictation.ts cuts, hears and keeps it like any take. The app owns the switch ({t:'phoneAudio', on?} →
// {t:'phoneAudio', on, available, title, text}; Settings › General shows it). A take: {t:'mix.start', id} →
// {t:'mix.started', id, phone, problem?}, then {t:'mix.pcm', id, data} blocks (16 kHz mono PCM16 little-endian, base64)
// until close() sends {t:'mix.stop', id}. {t:'mix.failed', id} (the app's microphone did not open) falls back to this
// page's own microphone; {t:'mix.alone', id, problem} says once that the phone's sound stopped; {t:'mix.lost', id} ends
// the blocks (the take finishes with what came). A line for the person (problem) goes to the status line.
// Owns: the switch's signal and the native source's lifetime. Never: mixes, encodes or sends audio itself, asks
// Android, or listens to another take's messages.

import { signal } from '@preact/signals';
import { isAndroidApp } from '../pwa/native.ts';
import { hasNativePort, onNative, sendNative } from '../pwa/native-port.ts';
import type { Microphone, SampleListener } from './microphone.ts';
import { PCM_RATE } from './pcm.ts';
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

/** This page's dictation source: the app's mix when the switch is on, else `own` (the browser's microphone). */
export function withPhoneAudio(onSamples: SampleListener, own: () => Promise<Pick<Microphone, 'close'>>): Promise<Pick<Microphone, 'close'>> {
  return phoneAudioWanted() ? openPhoneMix(onSamples, own) : own();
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
  const bytes = atob(data);
  const out = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const value = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
    out[i] = (value >= 0x8000 ? value - 0x10000 : value) / 32768;
  }
  return out;
}

/** The app's mixed source for one take; `own` opens this page's microphone where the app's could not open. */
export function openPhoneMix(onSamples: SampleListener, own: () => Promise<Pick<Microphone, 'close'>>, port: MixPort = appPort): Promise<Pick<Microphone, 'close'>> {
  const id = `mix-${Date.now().toString(36)}-${++ids}`;
  return new Promise((resolve, reject) => {
    let answered = false;
    let open = true;
    const offs: Array<() => void> = [];
    const quiet = () => { for (const off of offs.splice(0)) off(); };
    const close = () => {
      if (!open) return;
      open = false;
      quiet();
      port.send({ t: 'mix.stop', id });
    };
    const mine = (type: string, fn: (msg: Record<string, unknown>) => void) => offs.push(port.on(type, (msg) => { if (msg.id === id) fn(msg); }));
    const fallBack = () => {
      answered = true;
      open = false;
      quiet();
      own().then(resolve, reject);
    };
    mine('mix.started', (msg) => {
      if (answered) return;
      answered = true;
      if (typeof msg.problem === 'string' && msg.problem) port.notice(msg.problem);
      resolve({ close });
    });
    mine('mix.failed', () => { if (!answered) fallBack(); });
    mine('mix.pcm', (msg) => {
      if (!answered || !open || typeof msg.data !== 'string') return;
      onSamples(pcmSamples(msg.data), PCM_RATE);
    });
    mine('mix.alone', (msg) => { if (typeof msg.problem === 'string' && msg.problem) port.notice(msg.problem); });
    mine('mix.lost', () => { open = false; quiet(); });
    if (!port.send({ t: 'mix.start', id })) fallBack();
  });
}
