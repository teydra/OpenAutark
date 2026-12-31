// The panel's end of the live line: sound goes out and words come back about ten times a second, through the app (voice.line).
// It opens with the microphone, closes soon after it, and comes back by itself; meanwhile the ear reads as it can (moon-ear.ts).
// Owns: the order of sound and ends, opening again. Never: the login or the socket (runtime voice/live-hearing.ts), what is a sentence.
import type { MoonLine } from './moon-ear.ts';

export interface LineStep { line: string; sound?: string; end?: true; close?: true }
export interface LineTold { state: 'opening' | 'up' | 'gone'; items: Array<{ n: number; words: string }> }

export interface MoonLineDeps {
  ask(step: LineStep): Promise<LineTold>;
  heard(piece: number, words: string): void;
  lost(): void;
}

export interface MoonLineEnd extends MoonLine {
  /** The microphone opened or closed. */
  want(on: boolean): void;
  /** Called about ten times a second. */
  tick(): void;
  close(): void;
}

/** Self-contained: the page carries it as text (Function.toString). */
export function moonLine(deps: MoonLineDeps): MoonLineEnd {
  const STEP = 80, BUSY = 3000, IDLE = 5000, AGAIN = 10_000;
  let id = '', up = false, wanted = false, busy = false, asked = 0, active = 0, again = 0;
  let out: Array<Float32Array | undefined> = []; // undefined: a piece ends here

  /** 16 kHz to base64 PCM16 at 24 kHz, what the line hears. */
  const pcm = (sounds: Float32Array[]): string => {
    let bin = '';
    for (const from of sounds) for (let i = 0, n = Math.round(from.length * 1.5); i < n; i++) {
      const at = i / 1.5, k = Math.floor(at), rest = at - k;
      const value = Math.round(Math.max(-1, Math.min(1, from[k]! * (1 - rest) + (from[k + 1] ?? from[k]!) * rest)) * 32767);
      bin += String.fromCharCode(value & 255, (value >> 8) & 255);
    }
    return btoa(bin);
  };
  const end = (): void => { id = ''; up = false; out = []; };
  const close = (): void => {
    if (id) deps.ask({ line: id, close: true }).catch(() => {});
    end();
    again = 0;
  };
  const step = async (): Promise<void> => {
    const now = Date.now();
    if (busy || (now - asked < STEP && !out.includes(undefined))) return;
    const quiet = !out.length && now - active > BUSY;
    if (!id) {
      if (!wanted || now < again) return;
      id = Math.random().toString(36).slice(2) + now.toString(36);
      again = now + AGAIN;
    } else if (quiet && !wanted) { close(); deps.lost(); return; } /* the next line counts its pieces from 0 again: the ear forgets this one's words */ else if (up && quiet && now - asked < IDLE) return;
    busy = true;
    asked = now;
    const mine = id, stop = out.indexOf(undefined);
    const sounds = out.splice(0, stop < 0 ? out.length : stop + 1).filter((one) => one !== undefined);
    try {
      const told = await deps.ask({ line: mine, ...(sounds.length ? { sound: pcm(sounds) } : {}), ...(stop < 0 ? {} : { end: true }) });
      if (mine !== id) return;
      if (told.state === 'gone') { end(); deps.lost(); return; }
      up = told.state === 'up';
      for (const item of told.items) { active = Date.now(); deps.heard(item.n, item.words); }
    } catch { if (mine === id) { end(); deps.lost(); } } finally {
      busy = false;
      if (out.includes(undefined)) void step();
    }
  };
  return {
    up: () => up,
    sound(samples) { if (!up) return; out.push(samples); active = Date.now(); void step(); },
    end() { if (!up) return; out.push(undefined); active = Date.now(); void step(); },
    dead() { close(); again = Date.now() + AGAIN; deps.lost(); },
    want(on) { wanted = on; active = Date.now(); void step(); },
    tick() { void step(); },
    close,
  };
}
