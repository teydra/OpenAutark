// C38: what a running recording sends to the runtime (runtime/calls/recording.ts), in order and about once a second: the
// mixed sound as the browser encodes it, and what each person says, cut into turns (shared/voice/turns.ts). So a crash of this
// window costs about a second. The first call that fails ends it: the runtime has ended the recording or is gone.
// Owns: the order, the pieces' size and the turns' numbers. Never: opens audio (recorder.ts) or shows anything.

import { TurnCutter, type TurnPart } from '../../shared/voice/turns.ts';
import { toBase64 } from '../lib/files.ts';

/** A second of 16 kHz PCM16. */
const PIECE_BYTES = 32_000;

/** A speaker's own file: its number in this recording, whose it is, and when in the recording it began (ms). */
export interface TrackOf { n: number; name: string; at: number }

export interface FeedDeps {
  audio(data: string, track?: TrackOf): Promise<unknown>;
  speech(part: { turn: number; name: string; at: number; data?: string; done?: boolean }): Promise<unknown>;
  /** Nothing is sent any more (once). */
  failed(error: unknown): void;
}

interface Speaker { name: string; cutter: TurnCutter; held?: { turn: number; at: number; pcm: Uint8Array[]; bytes: number } }

function joined(blocks: readonly Uint8Array[], bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  let at = 0;
  for (const block of blocks) { out.set(block, at); at += block.byteLength; }
  return out;
}

export class RecordingFeed {
  private readonly deps: FeedDeps;
  private readonly speakers = new Map<string, Speaker>();
  private turns = 0;
  private line: Promise<void> = Promise.resolve();
  private broken = false;

  constructor(deps: FeedDeps) { this.deps = deps; }

  /** The next bytes of the mixed sound, or of one speaker's own (read in their turn: a Blob gives them later). */
  sound(read: () => Promise<Uint8Array>, track?: TrackOf): void {
    this.send(async () => { const bytes = await read(); if (bytes.byteLength) await this.deps.audio(toBase64(bytes), track); });
  }

  /** One block of a person's 16 kHz PCM16 that starts `at` ms into the recording. */
  speak(key: string, name: string, pcm: Uint8Array, at: number): void {
    let speaker = this.speakers.get(key);
    if (!speaker) this.speakers.set(key, speaker = { name, cutter: new TurnCutter(() => ++this.turns) });
    speaker.name = name;
    const others = [...this.speakers.values()].some((one) => one !== speaker && one.cutter.speaking);
    this.take(speaker, speaker.cutter.push(pcm, at, others));
  }

  /** This person is muted or gone: what they were saying ends here. */
  pause(key: string): void {
    const speaker = this.speakers.get(key);
    if (speaker) this.take(speaker, speaker.cutter.flush());
  }

  /** Sends what is left; resolves when all of it arrived or it broke. */
  async end(): Promise<void> {
    for (const key of this.speakers.keys()) this.pause(key);
    await this.line;
  }

  private take(speaker: Speaker, part: TurnPart | null): void {
    if (!part) return;
    const held = speaker.held ??= { turn: part.turn, at: part.at, pcm: [], bytes: 0 };
    for (const block of part.pcm) { held.pcm.push(block); held.bytes += block.byteLength; }
    if (!part.done && held.bytes < PIECE_BYTES) return;
    speaker.held = undefined;
    const { name } = speaker;
    this.send(() => this.deps.speech({
      turn: held.turn, name, at: held.at, ...(held.bytes ? { data: toBase64(joined(held.pcm, held.bytes)) } : {}), ...(part.done ? { done: true } : {}),
    }));
  }

  private send(step: () => Promise<unknown>): void {
    this.line = this.line.then(async () => {
      if (this.broken) return;
      try { await step(); } catch (error) { this.broken = true; this.deps.failed(error); }
    });
  }
}
