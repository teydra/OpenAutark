// How long the page waits on an open socket before it takes it for dead (lib/rpc.ts, phone and browser), and for whom longer.
// A slow line is no dead one (24.12.2026: past its daily budget the meeting server lets a device's bytes through slowly, and
// one answer of 150 KB was cut, asked again and cut again without end). Neither a browser's socket nor the apps' link tells a
// page anything before a whole frame is there, so the page cannot see the bytes come. Instead `patience` doubles these waits
// each time the page itself gave up an open socket: the first try is as quick as ever, the next ones let a longer frame
// through. It is back at 1 once everything asked was answered and nothing more is asked for a moment.
// Owns: the waits and the calls that carry a file's bytes. Never: probes, closes or opens a socket (rpc.ts).
import { SILENT_MS } from '../../shared/api/protocol.ts';

/** A call that got no answer for this long since it went out probes the socket (probe: 3 s more for the answer). */
export const ANSWER_QUIET_MS = 4_000;
const PROBE_MS = 3_000;
/** At most 64 s for an answer and 48 s for the probe: one frame of about 1.7 MB at the meeting server's slow 16,000 bytes/s. */
const PATIENCE_LIMIT = 16;

/**
 * Calls that carry a file's bytes in one frame (lib/files.ts: a preview up to 8 MB, an upload chunk of 4 MB, 512 KB from a phone's link): on a slow
 * link that frame takes longer than a probe, which waits behind it: while one is out the socket is not probed. A read holds up
 * the beats too and gets up to MOVING_LIMIT silent minutes (review 27.11.2026: cutting under it would reload, ask again and cut
 * again); under an upload they come between two chunks at the latest, so a silent minute is a dead link (7.1.6).
 */
export const READING = new Set<string>(['files.read']);
export const MOVING = new Set<string>([...READING, 'files.upload', 'files.uploadChunk']);
export const MOVING_LIMIT = 5;

export class LineWaits {
  private patience = 1;
  private rested: ReturnType<typeof setTimeout> | undefined;

  /** For any answer, once a call went out. */
  get answer(): number { return ANSWER_QUIET_MS * this.patience; }
  /** For the probe's answer, and for a fresh socket's PC to name its version. */
  get probe(): number { return PROBE_MS * this.patience; }
  /** For any frame: a minute, two on a slow line – longer than the longest wait for an answer, so it never cuts first. */
  get silence(): number { return SILENT_MS * Math.min(this.patience, 2); }

  /** The page gave up an open socket for want of an answer: dead or only slow, the next one gets twice the time. */
  gaveUp(): void { this.patience = Math.min(this.patience * 2, PATIENCE_LIMIT); }

  asked(): void { clearTimeout(this.rested); }

  /** An answer came; `all`: nothing else is waited for. A load asks in steps, so only a pause ends the patience. */
  answered(all: boolean): void {
    clearTimeout(this.rested);
    if (all && this.patience > 1) this.rested = setTimeout(() => { this.patience = 1; }, ANSWER_QUIET_MS);
  }
}
