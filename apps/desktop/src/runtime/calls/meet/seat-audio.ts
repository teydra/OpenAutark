// F4 (meetings, PR 1): the pump between the seat's page and the Audio Port's PCM. Every 100 ms it pulls what the meeting said
// (`__autarkSeat.pull`, seat-page.ts) and cuts it into the port's 960-byte frames (the port's own `Framer`); what the call sends is
// pushed back in batches of at most 100 ms. Counts what a live run needs: bytes, pulls, the slowest pull, the page's underruns and stalls.
// Owns: the two timers, the batching and the counters. Never: opens a browser (seat-browser.ts) or knows a call.

import { AUDIO_PORT_FRAME_BYTES, AUDIO_PORT_RATE } from '../../../shared/model/call-live.ts';
import { Framer } from '../audio-port/frames.ts';
import type { SeatCdp } from './seat-cdp.ts';

/** Runs JavaScript in the seat's page and returns its value. */
export type PageEval = (expression: string) => Promise<unknown>;

export function pageEval(cdp: SeatCdp, sessionId: string): PageEval {
  return async (expression) => {
    const result = await cdp.send<{ result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'The seat page threw.');
    return result.result?.value;
  };
}

export const PUMP_INTERVAL_MS = 100;
/** 100 ms of PCM16 at the port's rate. */
export const PUSH_BATCH_BYTES = (AUDIO_PORT_RATE / 10) * 2;

export interface PumpStats {
  pulls: number; pulledBytes: number; pushedBytes: number; slowestPullMs: number; failures: number;
  /** From the page: late voice chunks, the longest gap in ms, stalls of the capture clock, the longest in ms, ring overflow samples, remote tracks seen. */
  under: number; maxGap: number; stalls: number; maxStall: number; dropped: number; tracks: number;
}

interface PullResult { b64: string; t0: number; under: number; maxGap: number; dropped: number; stalls: number; maxStall: number; tracks: number }

export class SeatPump {
  readonly stats: PumpStats = { pulls: 0, pulledBytes: 0, pushedBytes: 0, slowestPullMs: 0, failures: 0, under: 0, maxGap: 0, stalls: 0, maxStall: 0, dropped: 0, tracks: 0 };
  private readonly framer = new Framer();
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;
  /** Bytes the framer holds back from earlier pulls (less than one frame). */
  private carry = 0;
  private onFrame: (frame: Uint8Array, takenAt: number) => void = () => undefined;

  private readonly page: PageEval;

  constructor(page: PageEval) { this.page = page; }

  /** Starts pulling. `onFrame` gets each 960-byte frame with the time (ms) its first sample was taken in the page. */
  start(onFrame: (frame: Uint8Array, takenAt: number) => void): void {
    this.onFrame = onFrame;
    this.timer = setInterval(() => { void this.tick(); }, PUMP_INTERVAL_MS);
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** PCM from the call to the page; goes out at the next tick, or at once when 100 ms are waiting. */
  push(pcm: Uint8Array): void {
    this.pending.push(pcm);
    this.pendingBytes += pcm.byteLength;
    if (this.pendingBytes >= PUSH_BATCH_BYTES) void this.flush();
  }

  private async flush(): Promise<void> {
    if (!this.pendingBytes) return;
    const all = Buffer.concat(this.pending);
    this.pending = []; this.pendingBytes = 0;
    try { await this.page(`__autarkSeat.push(${JSON.stringify(all.toString('base64'))})`); this.stats.pushedBytes += all.byteLength; }
    catch { this.stats.failures += 1; }
  }

  private async tick(): Promise<void> {
    if (this.busy) return; // a slow pull is not stacked up
    this.busy = true;
    try {
      void this.flush();
      const began = Date.now();
      const got = await this.page('__autarkSeat.pull()') as PullResult | undefined;
      if (!got) return;
      this.stats.pulls += 1;
      this.stats.slowestPullMs = Math.max(this.stats.slowestPullMs, Date.now() - began);
      Object.assign(this.stats, { under: got.under, maxGap: got.maxGap, stalls: got.stalls, maxStall: got.maxStall, dropped: got.dropped, tracks: got.tracks });
      const pcm = Buffer.from(got.b64, 'base64');
      this.stats.pulledBytes += pcm.byteLength;
      // a frame's time: the pull's first sample, minus the bytes the framer still held from before it, plus 20 ms per frame (48 bytes per ms)
      const started = got.t0 - this.carry / 48;
      let k = 0;
      for (const frame of this.framer.push(pcm)) this.onFrame(frame, started + 20 * k++);
      this.carry = (this.carry + pcm.byteLength) % AUDIO_PORT_FRAME_BYTES;
    } catch { this.stats.failures += 1; }
    finally { this.busy = false; }
  }
}
