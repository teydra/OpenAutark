// Any range of a file's bytes, read in pieces of 1 MiB as they are needed: a file of 800 MB costs the memory of the few
// pieces the person is reading. The last KEPT pieces stay, so scrolling back and forth asks for nothing twice. The size is
// the one of the first answer: what a running program adds to its log later is there after a Reload, and every place in
// the text stays where it is until then.
// Owns: the pieces held and which one to ask for. Never: where bytes come from (`ask`) or what they mean (blocks.ts).

/** One piece; files.piece sends at most this much in one answer. */
export const PIECE = 1024 * 1024;
const KEPT = 4;

/** The bytes from `offset` on (as many as the answer holds) and the file's whole size. */
export type AskPiece = (offset: number) => Promise<{ bytes: Uint8Array; size: number }>;

export class FileBytes {
  readonly #ask: AskPiece;
  /** The pieces held or on their way, by their number, the one used last at the end. */
  readonly #pieces = new Map<number, Promise<Uint8Array>>();
  #size = -1;

  constructor(ask: AskPiece) { this.#ask = ask; }

  /** The file's whole size (known with its first piece). */
  async size(): Promise<number> {
    if (this.#size < 0) await this.#piece(0);
    return this.#size;
  }

  /** The bytes from `from` up to `to`, fewer only where the file ends. */
  async read(from: number, to: number): Promise<Uint8Array> {
    const end = Math.min(to, await this.size());
    if (from >= end) return new Uint8Array(0);
    const out = new Uint8Array(end - from);
    for (let at = from; at < end;) {
      const start = Math.floor(at / PIECE) * PIECE;
      const part = (await this.#piece(start / PIECE)).subarray(at - start, end - start);
      out.set(part, at - from);
      at += part.length;
    }
    return out;
  }

  /** Has the piece around `at` fetched ahead; whoever reads it later hears of a failure. */
  warm(at: number): void {
    if (at >= 0 && at < this.#size) this.#piece(Math.floor(at / PIECE)).catch(() => undefined);
  }

  #piece(nr: number): Promise<Uint8Array> {
    let piece = this.#pieces.get(nr);
    if (!piece) {
      piece = this.#load(nr);
      const loading = piece;
      loading.catch(() => { if (this.#pieces.get(nr) === loading) this.#pieces.delete(nr); }); // the next read asks again
    }
    this.#pieces.delete(nr);
    this.#pieces.set(nr, piece);
    for (const old of this.#pieces.keys()) {
      if (this.#pieces.size <= KEPT) break;
      this.#pieces.delete(old);
    }
    return piece;
  }

  /** A whole piece: an answer that holds less of it is filled up. */
  async #load(nr: number): Promise<Uint8Array> {
    const start = nr * PIECE;
    let held = new Uint8Array(0);
    for (;;) {
      const { bytes, size } = await this.#ask(start + held.length);
      if (this.#size < 0) this.#size = size;
      else if (size < this.#size) throw new Error('The file changed on disk.');
      const whole = Math.max(0, Math.min(PIECE, this.#size - start));
      if (!bytes.length && held.length < whole) throw new Error('The file ended early.');
      const joined = new Uint8Array(Math.min(whole, held.length + bytes.length));
      joined.set(held);
      joined.set(bytes.subarray(0, joined.length - held.length), held.length);
      if (joined.length >= whole) return joined;
      held = joined;
    }
  }
}
