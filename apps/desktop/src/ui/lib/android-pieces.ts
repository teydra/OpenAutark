// Native Mic blocks are already PCM16. Match Bubble Dictation.heard and SpokenAudio.quietCut
// without compressing pauses or requantizing the samples. Only recognition trims the edges.
// Owns: buffering and cutting native PCM. Never: trimming or storing the recording.
import { pcmLevel } from '../../shared/voice/stamps.ts';
import type { Piece } from './take-pieces.ts';

const BYTES_MS = 32;
const WINDOW = 50 * BYTES_MS;

export class AndroidPieces {
  private readonly buffer = new Uint8Array(60_000 * BYTES_MS);
  private length = 0;

  push(block: Uint8Array): Piece | null {
    const piece = this.length + block.length > this.buffer.length ? this.cut(this.quietCut()) : null;
    this.buffer.set(block, this.length);
    this.length += block.length;
    return piece;
  }

  flush(): Piece | null {
    return this.length ? this.cut(this.length) : null;
  }

  private quietCut(): number {
    let best = Infinity;
    let cut = this.length;
    for (let i = this.length - 8_000 * BYTES_MS; i + WINDOW <= this.length; i += WINDOW / 2) {
      const level = pcmLevel(this.buffer.subarray(i, i + WINDOW));
      if (level < best) { best = level; cut = i + WINDOW / 2; }
    }
    return cut;
  }

  private cut(end: number): Piece {
    const pcm = this.buffer.slice(0, end);
    this.buffer.copyWithin(0, end, this.length);
    this.length -= end;
    return { pcm: [pcm], ms: end / BYTES_MS };
  }
}
