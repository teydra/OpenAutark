// Spoken fallback on the guest page. Only the current meeting's member links can supply a line.
// Owns: a short playback queue and recent opaque tokens. Never: chat, storage, network voices or replies.

import type { PeerMedia } from '../chat/call/people-media.ts';
import type { GuestState } from './guest-media.ts';

const MAX_TEXT = 4096;
const MAX_PENDING = 4;
const RECENT = 512;

type Reading = { read: 'start'; token: string; text: string } | { read: 'stop'; token: string };

function reading(raw: string): Reading | undefined {
  if (raw.length > 6 * MAX_TEXT + 128) return; // even if every character needed a JSON escape
  try {
    const frame = JSON.parse(raw);
    if (typeof frame?.token !== 'string' || !/^[0-9a-f]{64}$/.test(frame.token)) return;
    const keys = Object.keys(frame).length;
    if (frame.read === 'stop' && keys === 2) return frame;
    if (frame.read === 'start' && keys === 3 && typeof frame.text === 'string'
      && frame.text.length <= MAX_TEXT && frame.text.trim()) return frame;
  } catch { /* not a reading */ }
}

function localVoice(): SpeechSynthesisVoice | undefined {
  const local = speechSynthesis.getVoices().filter((voice) => voice.localService === true);
  return local.find((voice) => voice.default) ?? local.find((voice) => voice.lang === globalThis.navigator?.language) ?? local[0];
}

export class GuestReadingPlayer {
  private members = new Set<string>();
  private volume = 0;
  private readonly seen = new Set<string>();
  private queue: Array<{ from: string; token: string; text: string }> = [];
  private active?: SpeechSynthesisUtterance;
  private waiting?: () => void;

  /** Inside Join: request the voice list, and unlock speech on phones that need a tap. */
  prepare(): void {
    try {
      const voice = localVoice();
      if (!voice) return;
      const silent = new SpeechSynthesisUtterance('');
      silent.voice = voice;
      speechSynthesis.speak(silent);
    } catch { /* speech is optional */ }
  }

  /** The host's roster identifies member connections. Live audio from any of them wins. */
  follow({ phase, people, volume }: GuestState, you: string, far: ReadonlyMap<string, PeerMedia>, open: (id: string) => boolean): void {
    const members = new Set<string>();
    let live = false;
    for (const { id, media, guest, agent } of people) {
      if (phase !== 'in' || !media || guest || agent || id === you) continue;
      const peer = far.get(id);
      if (peer?.voiced || peer?.voice) live = true;
      if (open(id)) members.add(id);
    }
    this.update(members, live, volume);
  }

  update(members: Set<string>, live: boolean, volume: number): void {
    this.members = members;
    this.volume = live ? 0 : volume;
    this.remove((line) => !this.volume || !members.has(line.from));
  }

  message(from: string, raw: string): void {
    if (!this.members.has(from)) return;
    const frame = reading(raw);
    if (!frame) return;
    const known = this.seen.has(frame.token);
    // A stop or a suppressed start may beat a copy on another member's connection.
    this.seen.add(frame.token);
    if (this.seen.size > RECENT) this.seen.delete(this.seen.values().next().value!);
    if (frame.read === 'stop') { this.remove((line) => line.token === frame.token); return; }
    if (known || !this.volume || this.queue.length >= MAX_PENDING || this.queue.some((line) => line.token === frame.token)) return;
    this.queue.push({ from, token: frame.token, text: frame.text });
    this.play();
  }

  close(): void {
    this.update(new Set(), false, 0);
    this.seen.clear();
  }

  private remove(matches: (line: { from: string; token: string }) => boolean): void {
    const first = this.queue[0];
    this.queue = this.queue.filter((line) => !matches(line));
    if (first === this.queue[0]) return;
    this.waiting?.();
    if (this.active) {
      this.active = undefined; // cancel may report an error or end, now or much later
      try { speechSynthesis.cancel(); } catch { /* engine gone */ }
    }
    this.play();
  }

  private play(wait = true): void {
    if (this.active || this.waiting || !this.queue.length) return;
    try {
      const voice = localVoice();
      if (voice) {
        const line = new SpeechSynthesisUtterance(this.queue[0].text);
        line.voice = voice;
        line.lang = voice.lang;
        line.volume = this.volume / 100;
        line.onend = line.onerror = () => {
          if (this.active !== line) return;
          this.active = undefined;
          this.queue.shift();
          this.play();
        };
        this.active = line;
        speechSynthesis.speak(line);
        return;
      }
      // Chromium may still be loading voices. Never leave a stale line waiting for a later call.
      if (wait && speechSynthesis.addEventListener) {
        const retry = () => {
          if (this.waiting !== cleanup) return;
          cleanup();
          this.play(false);
        };
        const cleanup = () => {
          this.waiting = undefined;
          clearTimeout(timer);
          speechSynthesis.removeEventListener('voiceschanged', retry);
        };
        const timer = setTimeout(retry, 1500);
        this.waiting = cleanup;
        speechSynthesis.addEventListener('voiceschanged', retry);
        return;
      }
    } catch { /* missing or blocked speech: leave the call running */ }
    this.active = undefined;
    this.queue = [];
  }
}
