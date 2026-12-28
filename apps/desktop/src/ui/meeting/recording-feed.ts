// C38: what a running recording sends to the runtime (runtime/calls/recording.ts), in order and about once a second: the
// mixed sound as the browser encodes it, and what each person says, cut into turns (shared/voice/turns.ts). So a crash of this
// window costs about a second. The first call that fails ends it: the runtime has ended the recording or is gone.
// Each speaker's own file goes on a line of its own behind that: it may be slow, stop early or fail without holding up or
// ending the recording, and its end says which files are not whole.
// Owns: the order, the pieces' size and the turns' numbers. Never: opens audio (recorder.ts) or shows anything.

import { TurnCutter, type TurnPart } from '../../shared/voice/turns.ts';
import { toBase64 } from '../lib/files.ts';

/** A second of 16 kHz PCM16. */
const PIECE_BYTES = 32_000;
/** This much of the speakers' own files may wait for a slow link (about eight minutes of one voice). */
export const TRACK_BACKLOG = 4 * 1024 * 1024;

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
  private trackLine: Promise<void> = Promise.resolve();
  private waiting = 0;
  /** Per speaker's file: pieces still to send. */
  private readonly unsent = new Map<number, number>();
  /** Files that miss something: they take no more, and after a failed send nothing queued either. */
  private readonly short = new Set<number>();
  private readonly lost = new Set<number>();
  private tracksOver = false;
  private stopTracks!: () => void;
  private readonly tracksStopped = new Promise<void>((resolve) => { this.stopTracks = resolve; });

  constructor(deps: FeedDeps) { this.deps = deps; }

  /** The next bytes of the mixed sound (read in their turn: a Blob gives them later). */
  sound(read: () => Promise<Uint8Array>): void {
    this.send(async () => { const bytes = await read(); if (bytes.byteLength) await this.deps.audio(toBase64(bytes)); });
  }

  /** The next `size` bytes of one speaker's own file. A file with a gap would not play, so after one it takes no more. */
  track(size: number, read: () => Promise<Uint8Array>, about: TrackOf): void {
    const { n } = about;
    if (this.tracksOver || this.short.has(n) || this.waiting + size > TRACK_BACKLOG) { this.short.add(n); return; }
    this.waiting += size;
    this.unsent.set(n, (this.unsent.get(n) ?? 0) + 1);
    this.trackLine = this.trackLine.then(async () => {
      await this.line; // on a slow link sound and speech go first: at most one piece of a file is in their way
      if (this.broken || this.tracksOver || this.lost.has(n)) return;
      try {
        const bytes = await read();
        if (bytes.byteLength) await this.deps.audio(toBase64(bytes), about);
        this.unsent.set(n, this.unsent.get(n)! - 1);
      } catch { this.short.add(n); this.lost.add(n); }
    }).then(() => { this.waiting -= size; });
  }

  /** Waits at most `ms` for the speakers' own files; answers with the numbers of those that are not whole. */
  async tracksEnd(ms: number): Promise<number[]> {
    const timer = setTimeout(() => this.dropTracks(), ms);
    await Promise.race([this.trackLine, this.tracksStopped]);
    clearTimeout(timer);
    for (const [n, left] of this.unsent) if (left) this.short.add(n);
    return [...this.short].sort((a, b) => a - b);
  }

  /** No more time for the speakers' own files. */
  dropTracks(): void {
    this.tracksOver = true;
    this.stopTracks();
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
