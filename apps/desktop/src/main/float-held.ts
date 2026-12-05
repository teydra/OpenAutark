// Einfach-Runde 29.11.2026: the float bar's recordings nobody could hear yet (upload or transcribe failed). They are
// kept in order, heard again by itself after againIn(tries, PACE.send) (shared/flow/again.ts: 5 s doubling to 60 s; the
// tries start again when a piece is heard or new audio is held) and stop at the first that fails again; Send takes what
// is still held along as audio. The timer is unref'd by the caller's `later` and cleared when nothing is held or on dispose.
// Owns: the list, the tries and the timer. Never: talks RPC or touches the bar's text (the bar gives `hear` and `heard`).

import { againIn, PACE } from '../shared/flow/again.ts';

/** The bar's note while a recording nobody could hear is kept. */
export const KEPT_NOTE = 'Recording kept – its words come as soon as it is heard; Send takes it along as audio.';

export interface HeldIo {
  /** A timer; returns its cancel. */
  later(ms: number, fn: () => void): () => void;
  /** Hears one recording: its words ('' = none); throws when it cannot be heard. */
  hear(wav: Buffer): Promise<string>;
  /** A post is running: its audio is in flight, so a retry waits. */
  busy(): boolean;
  /** Words came out of a held recording. */
  heard(words: string): void;
  /** A retry round ended (the bar redraws; `left` = how many are still held). */
  settled(left: number): void;
  log(line: string): void;
}

export class HeldAudio {
  list: Buffer[] = [];
  private tries = 0;
  private cancel: (() => void) | null = null;
  private running = false;
  private closed = false;

  private readonly io: HeldIo;

  constructor(io: HeldIo) { this.io = io; }

  /** A recording nobody could hear: kept, and heard again soon. */
  add(wav: Buffer): void {
    this.list.push(wav);
    this.tries = 0;
    this.later();
  }

  /** A post carrying `sent` succeeded: they go; what was held meanwhile stays. */
  sent(sent: Buffer[]): void {
    this.list = this.list.filter((wav) => !sent.includes(wav));
    if (this.list.length) { this.tries = 0; this.later(); } else this.stop();
  }

  stop(): void {
    this.cancel?.();
    this.cancel = null;
  }

  dispose(): void {
    this.closed = true;
    this.stop();
  }

  private later(): void {
    this.stop();
    if (this.closed || !this.list.length) return;
    this.tries++;
    this.cancel = this.io.later(againIn(this.tries, PACE.send), () => { this.cancel = null; void this.again(); });
  }

  private async again(): Promise<void> {
    if (this.closed || this.running) return;
    if (this.io.busy()) { this.later(); return; }
    this.running = true;
    let failed = false;
    try {
      while (this.list.length && !this.closed) {
        const wav = this.list[0]!;
        let words: string;
        try { words = await this.io.hear(wav); } catch (error) {
          if (this.closed) return;
          this.io.log(`float bar hear again failed: ${error instanceof Error ? error.message : 'error'}`);
          failed = true;
          break;
        }
        if (this.closed) return;
        const at = this.list.indexOf(wav);
        if (at < 0) continue; // went out with a send meanwhile: its words are not wanted
        this.list.splice(at, 1);
        this.tries = 0;
        if (words) this.io.heard(words);
      }
    } finally {
      this.running = false;
    }
    this.io.settled(this.list.length);
    if (failed || this.list.length) this.later();
  }
}
