// A long text in blocks of whole lines, read from any place in it, forward or backward. A block ends at a line's end, so
// blocks drawn one under the other look like the file; only a line longer than a block is cut, and then between two
// characters, never inside one.
// Owns: how the bytes are written (UTF-8, UTF-16, Western Windows) and where a block starts and ends. Never: fetches
// (bytes.ts) or draws.

import type { FileBytes } from './bytes.ts';

/** A block holds at most this many bytes and lines: small enough to draw in one frame. */
export const BLOCK = 32 * 1024;
export const LINES = 400;
/** How much of the start says whether this is text, and how it is written. */
export const HEAD = 64 * 1024;

export interface Block {
  /** Where its bytes start and end in the file. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** The file's first block, and its last. */
  readonly opens: boolean;
  readonly closes: boolean;
}

/** `bytes`: a letter is one byte or, in UTF-8, up to four. */
type Encoding = 'bytes' | 'utf-16le' | 'utf-16be';
const LF = 10;
const CR = 13;
/** Control characters a text holds: tab, line feed, carriage return, form feed, escape, backspace. */
const IN_TEXT = new Set([9, LF, CR, 12, 27, 8]);
/** The others stand in a log now and then (a bell, a Ctrl+Z); data is full of them. */
const ODD = 0.02;
/** Western text has few letters above 127; mostly such bytes are data, not words. */
const HIGH = 0.3;

/** These bytes as UTF-8; null when most of their letters are broken as such: older Western text, or data. */
function utf8(bytes: Uint8Array): string | null {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { /* some of it is broken */ }
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  let broken = 0;
  let good = 0;
  for (const char of text) if (char === '\uFFFD') broken++; else if (char > '\x7F') good++;
  return broken > good ? null : text;
}

/** How the text is written and where it starts (after its mark); null when these bytes are no text. */
export function encodingOf(head: Uint8Array): { encoding: Encoding; first: number } | null {
  if (head[0] === 0xff && head[1] === 0xfe) return { encoding: 'utf-16le', first: 2 };
  if (head[0] === 0xfe && head[1] === 0xff) return { encoding: 'utf-16be', first: 2 };
  let high = 0;
  let odd = 0;
  for (const byte of head) {
    if (byte === 0) return null;
    if (byte < 32 && !IN_TEXT.has(byte)) odd++;
    if (byte > 127) high++;
  }
  if (odd > head.length * ODD || (high > head.length * HIGH && utf8(head) === null)) return null;
  return { encoding: 'bytes', first: head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0 };
}

/** These bytes as text, one block's or a page's. A long log can hold UTF-8 and older Western letters, so each block is judged by its own. */
export function decoded(bytes: Uint8Array, encoding: Encoding): string {
  const text = encoding === 'bytes' ? utf8(bytes) ?? new TextDecoder('windows-1252').decode(bytes)
    : new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes);
  return text.replace(/\r\n?/g, '\n');
}

/** The code unit at `at` (a byte, or two of them in UTF-16). */
function unitAt(bytes: Uint8Array, at: number, encoding: Encoding): number {
  if (encoding === 'bytes') return bytes[at] ?? 0;
  const [low, high] = encoding === 'utf-16le' ? [bytes[at], bytes[at + 1]] : [bytes[at + 1], bytes[at]];
  return (low ?? 0) + 256 * (high ?? 0);
}

/** The last place in `bytes` between two characters (a line feed stays with its carriage return). */
export function lastBorder(bytes: Uint8Array, encoding: Encoding): number {
  const unit = encoding === 'bytes' ? 1 : 2;
  let end = bytes.length - (bytes.length % unit);
  if (unit === 2) {
    if ((unitAt(bytes, end - 2, encoding) & 0xfc00) === 0xd800) end -= 2; // the first half of a pair
  } else {
    let lead = end - 1;
    while (lead > end - 4 && lead > 0 && (bytes[lead]! & 0xc0) === 0x80) lead--;
    const byte = bytes[lead]!;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    if (lead + length > end) end = lead;
  }
  return unitAt(bytes, end - unit, encoding) === CR && end > unit ? end - unit : end;
}

export class TextBlocks {
  /** The text's first byte and the file's size: every block lies between them. */
  readonly first: number;
  readonly size: number;
  readonly #bytes: FileBytes;
  readonly #encoding: Encoding;
  /** Bytes per unit of the encoding; every border lies on a whole one. */
  readonly #unit: 1 | 2;

  constructor(bytes: FileBytes, size: number, found: { encoding: Encoding; first: number }) {
    this.#bytes = bytes;
    this.size = size;
    this.first = Math.min(found.first, size);
    this.#encoding = found.encoding;
    this.#unit = found.encoding.startsWith('utf-16') ? 2 : 1;
  }

  /** The file's text, or null when its start is no text. */
  static async open(bytes: FileBytes): Promise<TextBlocks | null> {
    const size = await bytes.size();
    const found = encodingOf(await bytes.read(0, HEAD));
    return found && new TextBlocks(bytes, size, found);
  }

  /** The block that starts at the border `from`; null at the file's end. */
  async after(from: number): Promise<Block | null> {
    if (from >= this.size) return null;
    const bytes = await this.#bytes.read(from, from + BLOCK);
    const ends = this.#lineEnds(bytes);
    const end = ends.length > LINES ? ends[LINES - 1]!
      : from + bytes.length >= this.size ? bytes.length
        : ends.at(-1) ?? lastBorder(bytes, this.#encoding);
    return this.#block(from, bytes.subarray(0, end));
  }

  /** The block that ends at the border `to`; null at the text's start. */
  async before(to: number): Promise<Block | null> {
    if (to <= this.first) return null;
    const from = this.#aligned(Math.max(this.first, to - BLOCK));
    const bytes = await this.#bytes.read(from, to);
    const starts = this.#lineEnds(bytes).filter((end) => end < bytes.length);
    if (from === this.first) starts.unshift(0);
    const start = starts.length ? starts[Math.max(0, starts.length - LINES)]! : this.#firstBorder(bytes);
    return this.#block(from + start, bytes.subarray(start));
  }

  /** The start of the line around `offset`; inside a line longer than a block, the next character. */
  async borderAt(offset: number): Promise<number> {
    const at = this.#aligned(Math.min(Math.max(Math.floor(offset), this.first), this.size));
    const from = this.#aligned(Math.max(this.first, at - BLOCK));
    const end = this.#lineEnds(await this.#bytes.read(from, at)).at(-1);
    if (end !== undefined) return from + end;
    return from === this.first ? from : at + this.#firstBorder(await this.#bytes.read(at, at + 4));
  }

  #block(start: number, bytes: Uint8Array): Block {
    const end = start + bytes.length;
    return { start, end, text: decoded(bytes, this.#encoding), opens: start <= this.first, closes: end >= this.size };
  }

  #aligned(offset: number): number { return offset - (offset % this.#unit); }

  /** Where the lines in `bytes` end: just after a line feed, or after a carriage return that none follows (old Macs, progress lines). */
  #lineEnds(bytes: Uint8Array): number[] {
    const ends: number[] = [];
    for (let next = this.#unit; next <= bytes.length; next += this.#unit) {
      const sign = unitAt(bytes, next - this.#unit, this.#encoding);
      if (sign === LF || (sign === CR && next < bytes.length && unitAt(bytes, next, this.#encoding) !== LF)) ends.push(next);
    }
    return ends;
  }

  /** The first place in `bytes` between two characters. */
  #firstBorder(bytes: Uint8Array): number {
    if (this.#unit === 2) return (unitAt(bytes, 0, this.#encoding) & 0xfc00) === 0xdc00 ? 2 : 0;
    let start = 0;
    while (start < 3 && start < bytes.length - 1 && (bytes[start]! & 0xc0) === 0x80) start++;
    return start;
  }
}
