// A microphone that stays live, for a dictation and, since 7.1.33, for a call (owner 19.12.2026: on the phone every now and
// then a take shows no waves and transcribes nothing, the next one works): one that opened but delivers no blocks – from the
// start or later – is closed and opened again by itself, in the same take or call. In the Android app only exact zeros since it
// opened count as dead, too (another recorder still holds the microphone); on a computer they do not: a headset that mutes
// pauses gives real zeros. Zeros after something was heard are left alone everywhere. The wait doubles with every try in a row
// and the tries end, so a microphone that is switched off is not opened for ever; one that could not be opened again (another
// app has it) is asked for until it can: the take never runs on with none. A call can ask for another one itself (`again`), when
// the person picks one. `signs` tell a call which one is in use and that it stays silent. Quiet is counted in checks, not read
// off a clock: a page that was busy gets its waiting blocks between two checks, so it never takes its own delay for a dead
// microphone. The bubble's own microphone does the same in the app (apps/android phoneuse/LiveMic.java).
// Owns: the watch and the reopening. Never: opens a microphone itself (`open` does), changes blocks, or leaves one open after close().

import { isAndroidApp } from '../pwa/native.ts';
import type { Microphone, SampleListener } from './microphone.ts';

type Source = Pick<Microphone, 'close'>;

export interface LiveMicrophone extends Source {
  /** Closes the one in use and opens the next one at once, also while one is being opened: that one is then never in use. */
  again(): void;
}

const CHECK_MS = 100;
/** Checks without a sign of life until the first reopening (doubled with every try in a row): in the Android app, and in a
 *  browser, where a headset that changes its mode may take a second or more to give its first sound. */
const QUIET_CHECKS = 7;
const QUIET_CHECKS_BROWSER = 20;
const TRIES = 4;

/** What a call hears about its microphone (a dictation needs none of it). */
export interface LiveSigns<S> {
  /** The microphone in use from here on; null: a silent one was closed and the next one is being opened. */
  source?(source: S | null): void;
  /** It stays silent although it was opened again (true), or sound came after all (false). */
  deaf?(deaf: boolean): void;
}

/** Opens a microphone through `open` and keeps it live until close(). The first opening's error is the caller's. */
export async function liveMicrophone<S extends Source>(onSamples: SampleListener, open: (onSamples: SampleListener) => Promise<S>, signs: LiveSigns<S> = {}): Promise<LiveMicrophone> {
  const android = isAndroidApp();
  const patience = android ? QUIET_CHECKS : QUIET_CHECKS_BROWSER;
  let source: S | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;
  let opening = 0;
  let quiet = 0;
  let tries = 0;
  let silent = false;

  const say = (now: boolean): void => {
    if (now === silent) return;
    silent = now;
    signs.deaf?.(now);
  };

  /** The listener of the next opening; blocks of an earlier one are dropped from here on. */
  const listener = (): SampleListener => {
    const mine = ++opening;
    let heard = false;
    return (samples, sampleRate) => {
      if (ended || mine !== opening) return;
      heard ||= !android || samples.some((value) => value !== 0);
      if (heard) { quiet = 0; tries = 0; say(false); }
      onSamples(samples, sampleRate);
    };
  };

  const watch = (): void => {
    timer = setTimeout(() => {
      // A browser may stop a hidden page's audio on purpose; the Android app records on.
      if (android || typeof document === 'undefined' || !document.hidden) quiet += 1;
      if ((tries < TRIES || !source) && quiet >= (patience << Math.min(tries, TRIES - 1))) void silence();
      else watch();
    }, CHECK_MS);
  };

  const silence = (): Promise<void> => {
    if (tries) say(true); // the one opened in its place gave nothing either
    tries = Math.min(tries + 1, TRIES);
    console.warn('[workforce] the microphone gives no sound: opened again');
    return reopen();
  };

  const reopen = async (): Promise<void> => {
    source?.close(); // first: the phone gives the sound to one recorder only
    source = null;
    signs.source?.(null);
    const hears = listener();
    const mine = opening;
    try {
      const next = await open(hears);
      if (ended || mine !== opening) { next.close(); return; }
      source = next;
      signs.source?.(next);
    } catch (error) {
      console.warn('[workforce] the microphone did not open again', error);
      if (ended || mine !== opening) return;
      say(true);
    }
    quiet = 0;
    watch();
  };

  source = await open(listener());
  signs.source?.(source);
  quiet = 0;
  watch();
  return {
    again: () => {
      if (ended) return;
      clearTimeout(timer);
      tries = 0; // another one gets its own tries
      void reopen();
    },
    close: () => {
      ended = true;
      clearTimeout(timer);
      source?.close();
      source = null;
    },
  };
}
