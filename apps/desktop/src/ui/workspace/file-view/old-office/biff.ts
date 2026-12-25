// An Excel string can cross any number of record boundaries. Only a break in the letters themselves adds
// a byte telling how wide the next letters are; a break in the style runs or between strings adds nothing.
// Owns: BIFF records, continued strings and the two forms of a packed number. Never: renders a cell.

import { check, large, locked, narrow, part, u16, u32, wide, type Bytes } from './binary.ts';

export class Records {
  private readonly file: Bytes;
  private at: number;
  private pos = 0;
  data: Bytes = new Uint8Array();
  type = 0;

  constructor(file: Bytes, start: number) {
    this.file = file;
    this.at = start;
  }

  next(): number {
    this.type = u16(this.file, this.at);
    this.data = part(this.file, this.at + 4, u16(this.file, this.at + 2));
    this.at += 4 + this.data.length;
    this.pos = 0;
    if (this.type === 0x2f) locked(); // FILEPASS
    return this.type;
  }

  private more() { check(this.next() === 0x3c && this.data.length); }

  private take(count: number): Bytes {
    if (count && this.pos === this.data.length) this.more(); // an empty text can end its record
    const out = part(this.data, this.pos, count);
    this.pos += count;
    return out;
  }

  private skip(count: number) {
    while (count > 0) {
      if (this.pos === this.data.length) this.more();
      const chunk = Math.min(count, this.data.length - this.pos);
      this.pos += chunk;
      count -= chunk;
    }
  }

  text(start: number, old?: TextDecoder, short = false): string {
    this.pos = start;
    const count = short ? this.take(1)[0] : u16(this.take(2), 0);
    if (old) return old.decode(this.take(count));
    const flags = this.take(1)[0];
    const runs = flags & 8 ? u16(this.take(2), 0) : 0;
    const extra = flags & 4 ? u32(this.take(4), 0) : 0;
    let width = 1 + (flags & 1);
    let value = '';
    for (let left = count; left > 0;) {
      if (this.pos === this.data.length) {
        this.more();
        width = 1 + (this.take(1)[0] & 1);
      }
      const n = Math.min(left, Math.floor((this.data.length - this.pos) / width));
      check(n > 0);
      const data = this.take(n * width);
      value += width === 1 ? narrow(data) : wide(data);
      left -= n;
    }
    this.skip(runs * 4 + extra);
    return value;
  }

  async shared(pause: () => Promise<void> | undefined): Promise<string[]> {
    const count = u32(this.data, 4);
    if (count > 1_000_000) large();
    this.pos = 8;
    const strings: string[] = [];
    for (let i = 0; i < count; i++) {
      if (!(i % 2048)) await pause();
      strings.push(this.text(this.pos));
    }
    return strings;
  }
}

export function double(data: Bytes, start: number): number {
  check(start + 8 <= data.length);
  return new DataView(data.buffer, data.byteOffset + start, 8).getFloat64(0, true);
}

const bits = new DataView(new ArrayBuffer(8));
export function rk(packed: number): number {
  bits.setUint32(4, packed & ~3, true);
  const number = packed & 2 ? packed >> 2 : bits.getFloat64(0, true);
  return packed & 1 ? number / 100 : number;
}
