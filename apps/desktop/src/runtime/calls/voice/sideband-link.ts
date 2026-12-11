// 3.1.183: the runtime's line to one Live call – its sideband WebSocket, from the first attach to the last. What is sent
// while it is not open waits here. A drop that is not ours attaches again to the same call (the provider accepts a second
// attach, also after 20 s without one – real runs 10.12.2026) before the voice is given up. Why it is paced: five tries
// without a pause are spent inside a short network cut; a call the provider has ended (the device's audio stopped) answers
// 404 only after about 5 s, so a count inside a time window never filled and dialled for ever. A 404 before the line was ever
// open is a call the provider never started: given up at once, with that reason.
// Owns: the socket, its queue, and the redial. Never: what arrives on it
// (live-webrtc.ts), what a lost line means for the call (voice-calls.ts).

import type { EngineSocket } from '../realtime/engine.ts';
import type { Later } from './last-words.ts';

/** The pauses before each new try after a drop. */
export const REDIAL_WAITS_MS = [300, 1_000, 2_000, 4_000] as const;
/** No further try once the drop is this old (two tries always run). */
export const REDIAL_BUDGET_MS = 10_000;
/** A try that neither opens nor fails this long is given up (the provider's own "not found" takes about 5 s). */
export const ATTACH_MS = 7_000;
/** A line open this long again counts its next drop from nothing; one that drops sooner goes on counting. */
export const STEADY_MS = 10_000;

/** What a successful redial says (the log's 'call voice sideband back'). */
export interface Redialed { tries: number; ms: number; why: string }

export interface SidebandLinkOptions {
  dial(): EngineSocket;
  message(data: unknown): void;
  /** The line is gone for good: why, with the tries. */
  lost(why: string): void;
  back?(info: Redialed): void;
  later: Later;
  now(): number;
}

export class SidebandLink {
  private readonly options: SidebandLinkOptions;
  private socket: EngineSocket | null = null;
  private ready = false;
  private done = false;
  private queue: string[] = [];
  /** The drop being repaired (or just repaired, until the line has held STEADY_MS). */
  private gap: { since: number; why: string; tries: number } | null = null;
  /** The one pending timer: the pause before a try, a try's time limit, or the steady period. */
  private timer: { stop(): void } | null = null;
  private attached = false;

  constructor(options: SidebandLinkOptions) {
    this.options = options;
    this.dial();
  }

  send(text: string): void {
    if (this.done) return;
    if (this.ready && this.socket) this.socket.send(text); else this.queue.push(text);
  }

  /** Ours: no redial follows. `farewell` goes out first if the line is open. */
  close(farewell?: string): void {
    if (this.done) return;
    this.done = true;
    this.stopTimer();
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    if (farewell && this.ready) { try { socket.send(farewell); } catch { /* gone */ } }
    try { socket.close(1000, 'call ended'); } catch { /* gone */ }
  }

  private dial(): void {
    this.stopTimer();
    if (this.done) return;
    let socket: EngineSocket;
    try { socket = this.options.dial(); } catch (error) { this.dropped((error as Error).message); return; }
    this.socket = socket;
    let failed = '';
    socket.on('open', () => { if (this.socket === socket) this.opened(socket); });
    socket.on('message', (data) => { if (this.socket === socket) this.options.message(data); });
    socket.on('error', (error) => { failed = error?.message ?? ''; }); // the close that follows decides
    socket.on('close', (code, reason) => {
      if (this.socket !== socket) return;
      const dropped = this.ready;
      this.socket = null;
      this.ready = false;
      const why = `sideband closed (${code}${String(reason ?? '') ? `: ${String(reason)}` : ''})`;
      if (code === 1000) this.fail(why); // the provider ended it properly: nothing to attach to
      else this.dropped(why, failed, dropped);
    });
    if (this.gap) this.timer = this.options.later(ATTACH_MS, () => {
      this.timer = null;
      this.socket = null;
      try { socket.close(); } catch { /* never opened */ }
      this.dropped('sideband did not answer');
    });
  }

  private opened(socket: EngineSocket): void {
    this.stopTimer();
    this.ready = true;
    this.attached = true;
    if (this.gap) {
      const { tries, since, why } = this.gap;
      this.options.back?.({ tries, ms: this.options.now() - since, why });
      this.timer = this.options.later(STEADY_MS, () => { this.timer = null; this.gap = null; });
    }
    for (const text of this.queue.splice(0)) socket.send(text);
  }

  /** `wasOpen`: the line itself dropped (a new gap), not one more try inside the running one. */
  private dropped(why: string, error = '', wasOpen = false): void {
    this.stopTimer();
    const now = this.options.now();
    const gap = this.gap ??= { since: now, why, tries: 0 };
    if (wasOpen) { gap.since = now; gap.why = why; }
    const last = error ? ` (last: ${error})` : '';
    if (this.attached && gap.tries > 0 && /\b404\b/.test(error)) { this.fail(`${gap.why}, the call is gone after ${gap.tries} tries${last}`); return; }
    // never attached and "not found": the provider created the call but never started it (11.12.2026: a voice it does not
    // speak) – no redial finds it, so this is said now, not after the tries
    if (!this.attached && /\b404\b/.test(error)) { this.fail(`the voice service never started this call (its first attach: ${error})`); return; }
    const wait = REDIAL_WAITS_MS[gap.tries];
    if (wait === undefined || (gap.tries >= 2 && now - gap.since >= REDIAL_BUDGET_MS)) { this.fail(`${gap.why}, ${gap.tries} tries${last}`); return; }
    gap.tries++;
    this.timer = this.options.later(wait, () => { this.timer = null; this.dial(); });
  }

  private fail(why: string): void {
    this.options.lost(why);
  }

  private stopTimer(): void {
    this.timer?.stop();
    this.timer = null;
  }
}
