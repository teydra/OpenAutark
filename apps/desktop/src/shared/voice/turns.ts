// C38: one person's sound in a recorded meeting, cut into turns while it runs. Who speaks is known from the connection, so
// each person has a cutter of their own and nothing guesses voices apart. A turn ends after TURN_GAP_MS of quiet once
// somebody else speaks or it is TURN_LONG_MS long, after TURN_REST_MS otherwise, at TURN_MAX_MS always; it keeps LEAD_MS of
// quiet at each edge, so no word is cut. Its sound leaves in parts as it is spoken, so a crash costs seconds and not the
// turn; a sound with less than TURN_MIN_VOICE_MS of voice (a cough, a click) never leaves at all.
// Owns: these pure rules (16 kHz PCM16 mono bytes in, parts out). Never: the microphone, the upload or the hearing.

import { pcmLevel, QuietGauge } from './stamps.ts';

export const TURN_GAP_MS = 700;
export const TURN_REST_MS = 2_500;
export const TURN_LONG_MS = 25_000;
export const TURN_MAX_MS = 90_000;
export const TURN_MIN_VOICE_MS = 300;
const LEAD_MS = 300;
const BYTES_PER_MS = 32; // 16 kHz × 2 bytes

/** The next sound of a turn: `turn` names it, `at` is where it starts in the recording (ms), `done` closes it (then `pcm` may be empty). */
export interface TurnPart { turn: number; at: number; pcm: Uint8Array[]; done: boolean }

interface Open { turn: number; at: number; ms: number; voice: number; quiet: number; held: Uint8Array[]; sent: boolean }

const msOf = (pcm: Uint8Array): number => pcm.byteLength / BYTES_PER_MS;
const length = (blocks: readonly Uint8Array[]): number => blocks.reduce((sum, block) => sum + msOf(block), 0);

/** Blocks from the front (or the back) of `blocks`, as many as fit LEAD_MS (one at least). */
function edge(blocks: Uint8Array[], from: 'front' | 'back'): Uint8Array[] {
  const kept: Uint8Array[] = [];
  for (const block of from === 'front' ? blocks : [...blocks].reverse()) {
    if (kept.length && length(kept) + msOf(block) > LEAD_MS) break;
    kept.push(block);
  }
  return from === 'front' ? kept : kept.reverse();
}

export class TurnCutter {
  private readonly next: () => number;
  private readonly gauge = new QuietGauge();
  private open: Open | null = null;
  private lead: Uint8Array[] = [];

  /** `next` numbers the turns of the whole recording, so no two people's turns share a number. */
  constructor(next: () => number) { this.next = next; }

  /** A turn with enough voice is open and not in a pause: this person is speaking. */
  get speaking(): boolean { return !!this.open && this.open.voice >= TURN_MIN_VOICE_MS && this.open.quiet < TURN_GAP_MS; }

  /** One block of 16 kHz PCM16 that starts `at` ms into the recording; `others`: somebody else is speaking. */
  push(pcm: Uint8Array, at: number, others: boolean): TurnPart | null {
    if (!pcm.byteLength) return null;
    const ms = msOf(pcm);
    const quiet = this.gauge.isQuiet(pcmLevel(pcm), ms);
    if (!this.open) {
      if (quiet) { this.lead = edge([...this.lead, pcm], 'back'); return null; }
      const before = length(this.lead);
      this.open = { turn: 0, at: Math.max(0, Math.round(at - before)), ms: before, voice: 0, quiet: 0, held: this.lead, sent: false };
      this.lead = [];
    }
    const open = this.open;
    open.held.push(pcm);
    open.ms += ms;
    if (quiet) open.quiet += ms;
    else { open.quiet = 0; open.voice += ms; }
    if (open.quiet >= TURN_REST_MS || open.ms >= TURN_MAX_MS || (open.quiet >= TURN_GAP_MS && (others || open.ms >= TURN_LONG_MS))) return this.close();
    return quiet || open.voice < TURN_MIN_VOICE_MS ? null : this.part(open, open.held, false);
  }

  /** The recording stops or the person leaves: what is open ends here. */
  flush(): TurnPart | null { return this.open ? this.close() : null; }

  private part(open: Open, pcm: Uint8Array[], done: boolean): TurnPart {
    if (!open.sent) { open.sent = true; open.turn = this.next(); }
    open.held = [];
    return { turn: open.turn, at: open.at, pcm, done };
  }

  private close(): TurnPart | null {
    const open = this.open!;
    this.open = null;
    // Blocks of a pause are held until a voice follows, so what is held after a sent part is the quiet at the end.
    if (open.quiet) this.lead = edge(open.held, 'back');
    if (open.voice < TURN_MIN_VOICE_MS) return null;
    return this.part(open, open.sent && open.quiet ? edge(open.held, 'front') : open.held, true);
  }
}
