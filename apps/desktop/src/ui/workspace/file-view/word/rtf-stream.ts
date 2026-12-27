// Read RTF as bytes, not a string: a counted binary field can contain even the closing brace, and two hex escapes may be
// the two halves of one letter. A control word ends at the first non-letter and consumes its number and at most one space.
// Owns: these boundaries and decoding the resulting byte runs and pictures. Never: decides what a group means.

import { CannotShow } from '../view-file.ts';
import type { Picture } from './model.ts';

type Bytes = Uint8Array<ArrayBuffer>;
type Token = { kind: 'open' } | { kind: 'close' } | { kind: 'raw'; data: Bytes } | { kind: 'bin'; data: Bytes }
  | { kind: 'byte'; value: number } | { kind: 'word'; name: string; value?: number };

const alpha = (n: number) => (n >= 65 && n <= 90) || (n >= 97 && n <= 122);
const digit = (n: number) => n >= 48 && n <= 57;
const nibble = (n: number) => digit(n) ? n - 48 : (n | 32) >= 97 && (n | 32) <= 102 ? (n | 32) - 87 : -1;
const damaged = () => new CannotShow('The file is damaged.');

export function* tokens(bytes: Bytes): Generator<Token> {
  if (!/^\{\\rtf\d/.test(String.fromCharCode(...bytes.subarray(0, 6)))) throw damaged();
  let i = 0;
  let depth = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b === 13 || b === 10) continue;
    if (b === 123) { depth++; yield { kind: 'open' }; continue; }
    if (b === 125) { yield { kind: 'close' }; if (!--depth) return; continue; }
    if (b !== 92) {
      const start = i - 1;
      while (i < bytes.length && i - start < 32_768 && bytes[i] !== 92 && bytes[i] !== 123 && bytes[i] !== 125 && bytes[i] !== 10 && bytes[i] !== 13) i++;
      yield { kind: 'raw', data: bytes.subarray(start, i) };
      continue;
    }
    const key = bytes[i++];
    if (key === 39) {
      const a = nibble(bytes[i++]);
      const c = nibble(bytes[i++]);
      if (a < 0 || c < 0) throw damaged();
      yield { kind: 'byte', value: a * 16 + c };
      continue;
    }
    if (!alpha(key)) { yield { kind: 'word', name: String.fromCharCode(key) }; continue; }
    const start = i - 1;
    while (alpha(bytes[i])) i++;
    if (i - start > 64) throw damaged();
    const name = String.fromCharCode(...bytes.subarray(start, i)).toLowerCase();
    const negative = bytes[i] === 45 && digit(bytes[i + 1]);
    if (negative) i++;
    let value: number | undefined;
    while (digit(bytes[i])) {
      value = (value ?? 0) * 10 + bytes[i++] - 48;
      if (value > 0xffffffff) throw damaged();
    }
    if (negative && value) value = -value;
    if (bytes[i] === 32) i++;
    if (name === 'bin') {
      if (value === undefined || value < 0 || value > bytes.length - i) throw damaged();
      yield { kind: 'bin', data: bytes.subarray(i, i + value) };
      i += value;
    } else yield { kind: 'word', name, value };
  }
  throw damaged(); // unmatched opening brace
}

export const fontPages = new Map([
  [77, 10000], [128, 932], [129, 949], [130, 1361], [134, 936], [136, 950], [161, 1253], [162, 1254], [163, 1258],
  [177, 1255], [178, 1256], [186, 1257], [204, 1251], [222, 874], [238, 1250], [254, 437], [255, 850],
]);

const labels = new Map([
  [65001, 'utf-8'], [932, 'shift_jis'], [936, 'gbk'], [949, 'euc-kr'], [950, 'big5'], [10000, 'macintosh'],
  [10007, 'x-mac-cyrillic'], [54936, 'gb18030'], [28591, 'iso-8859-1'], [28592, 'iso-8859-2'],
]);

/** The end of a 32K chunk need not be the end of a character. Only a change of destination or formatting ends the run. */
export class Run {
  private readonly data = new Uint8Array(32_768);
  private size = 0;
  private readonly decoders = new Map<number, TextDecoder>();
  private decoder?: TextDecoder;
  private start(page: number): void {
    if (this.decoder) return;
    let known = this.decoders.get(page);
    if (!known) {
      const label = labels.get(page) ?? (page === 874 || (page >= 1250 && page <= 1258) ? 'windows-' + page : 'windows-1252');
      known = new TextDecoder(label);
      if (this.decoders.size < 32) this.decoders.set(page, known);
    }
    this.decoder = known;
  }
  append(data: number | Bytes, page: number): string {
    this.start(page);
    if (typeof data === 'number') {
      this.data[this.size++] = data;
      if (this.size < this.data.length) return '';
      return this.drain(true);
    }
    return this.drain(true) + this.decoder!.decode(data, { stream: true });
  }
  private drain(stream: boolean): string {
    if (!this.decoder || (stream && !this.size)) return '';
    const out = this.decoder.decode(this.data.subarray(0, this.size), { stream });
    this.size = 0;
    return out;
  }
  finish(): string {
    const text = this.drain(false);
    this.decoder = undefined;
    return text;
  }
}

/** Collect at most one picture at a time. Unrecognised kinds get dimensions but no data. */
export class Drawing {
  readonly image: Picture = {};
  private type?: string;
  private data = new Uint8Array(0);
  private length = 0;
  private high = -1;
  private over = false;

  word(name: string, value?: number): void {
    if (name === 'pngblip') this.type = 'image/png';
    if (name === 'jpegblip') this.type = 'image/jpeg';
    if (value && value > 0) {
      if (name === 'picwgoal') this.image.width = value / 20;
      if (name === 'pichgoal') this.image.height = value / 20;
    }
  }

  add(data: Bytes, binary: boolean): void {
    if (!this.type || this.over) return;
    const need = this.length + (binary ? data.length : Math.ceil(data.length / 2));
    if (need > 16 * 1024 * 1024) { this.over = true; return; }
    if (need > this.data.length) {
      const more = new Uint8Array(Math.max(need, Math.min(16 * 1024 * 1024, this.data.length * 2), 1024));
      more.set(this.data);
      this.data = more;
    }
    if (binary) { this.data.set(data, this.length); this.length += data.length; return; }
    for (const byte of data) {
      const low = nibble(byte);
      if (low < 0) continue;
      if (this.high < 0) this.high = low;
      else { this.data[this.length++] = this.high * 16 + low; this.high = -1; }
    }
  }

  done(): Picture {
    if (!this.over && this.type && this.length) this.image.blob = new Blob([this.data.subarray(0, this.length)], { type: this.type });
    return this.image;
  }
}
