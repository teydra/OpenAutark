// A zip in the page: the list of its files and the bytes of one, inflated by the browser's own DecompressionStream (also in
// Node, for the tests). Word, Excel, PowerPoint and OpenDocument files, books and archives are all zips. The runtime has its
// own reader for the text it stores (runtime/files/zip.ts, on node:zlib); this one also reads zip64 and the names old Windows
// zips wrote. Bounded: so many files, so many bytes out of one and out of the whole archive, counted as they come out and
// not as the archive claims.
// Owns: the record layout, ZIP_VIEW_LIMITS, and an Office package's parts and relationships. Never: follows a name to a path, or
// inflates a file nobody asked for.

import { relationships, type Relationship } from '../../../shared/files/xml-scan.ts';
import { CannotShow } from './view-file.ts';

export const ZIP_VIEW_LIMITS = {
  files: 20_000,
  /** Out of one file. */
  entryBytes: 64 * 1024 * 1024,
  /** Out of all files read from one archive. */
  totalBytes: 192 * 1024 * 1024,
};

export interface ZipItem {
  /** The path as the archive names it, with "/" between folders. */
  name: string;
  folder: boolean;
  size: number;
  compressed: number;
  encrypted: boolean;
  method: number;
  /** Where its local header starts. */
  offset: number;
}

const DAMAGED = 'The file is damaged.';
// The letters above 127 in the character set of MS-DOS, which Windows still writes names of zip files in (ü, ö, ß …)
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

function nameOf(bytes: Uint8Array, utf8: boolean): string {
  try { return new TextDecoder('utf-8', { fatal: !utf8 }).decode(bytes); } catch { /* the old character set */ }
  let out = '';
  for (const byte of bytes) out += byte < 128 ? String.fromCharCode(byte) : CP437[byte - 128];
  return out;
}

/** Inflates `raw`, at most `max` bytes out of it. */
async function inflate(raw: Uint8Array<ArrayBuffer>, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.length;
      if (size > max) { void stream.cancel().catch(() => undefined); throw new CannotShow('It is too large to unpack here.'); }
      parts.push(value);
    }
  } catch (error) {
    throw error instanceof CannotShow ? error : new CannotShow(DAMAGED);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export class Zip {
  /** Every file and folder by its name; of two with one name the first. */
  readonly items = new Map<string, ZipItem>();
  private readonly bytes: Uint8Array<ArrayBuffer>;
  private readonly view: DataView;
  private left = ZIP_VIEW_LIMITS.totalBytes;

  /** Reads the list of files; throws CannotShow for what is no zip or a damaged one. */
  constructor(bytes: Uint8Array<ArrayBuffer>) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    try { this.list(); } catch (error) { throw error instanceof CannotShow ? error : new CannotShow(DAMAGED); }
  }

  private big(at: number): number {
    const value = this.view.getBigUint64(at, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new CannotShow(DAMAGED);
    return Number(value);
  }

  private list(): void {
    const { view, bytes } = this;
    let end = bytes.length - 22;
    const stop = Math.max(0, end - 0xffff);
    while (end >= stop && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < stop) throw new CannotShow(DAMAGED);
    let count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff) { // zip64: its own end record, found through the locator in front of this one
      const locator = end - 20;
      if (locator >= 0 && view.getUint32(locator, true) === 0x07064b50) {
        const record = this.big(locator + 8);
        if (view.getUint32(record, true) !== 0x06064b50) throw new CannotShow(DAMAGED);
        count = this.big(record + 32);
        at = this.big(record + 48);
      }
    }
    if (count > ZIP_VIEW_LIMITS.files) throw new CannotShow('It holds too many files to list here.');
    for (let index = 0; index < count; index++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new CannotShow(DAMAGED);
      const flags = view.getUint16(at + 8, true);
      const nameLength = view.getUint16(at + 28, true);
      const extraLength = view.getUint16(at + 30, true);
      const item: ZipItem = {
        name: nameOf(bytes.subarray(at + 46, at + 46 + nameLength), (flags & 0x800) !== 0).replaceAll('\\', '/'),
        folder: false, encrypted: (flags & 1) !== 0, method: view.getUint16(at + 10, true),
        compressed: view.getUint32(at + 20, true), size: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true),
      };
      item.folder = item.name.endsWith('/');
      this.wide(item, at + 46 + nameLength, extraLength);
      if (item.name && !this.items.has(item.name)) this.items.set(item.name, item);
      at += 46 + nameLength + extraLength + view.getUint16(at + 32, true);
    }
  }

  /** zip64's sizes and offset, for each of the three the short field could not hold. */
  private wide(item: ZipItem, from: number, length: number): void {
    for (let at = from; at + 4 <= from + length;) {
      const size = this.view.getUint16(at + 2, true);
      if (this.view.getUint16(at, true) === 1) {
        let next = at + 4;
        if (item.size === 0xffffffff) { item.size = this.big(next); next += 8; }
        if (item.compressed === 0xffffffff) { item.compressed = this.big(next); next += 8; }
        if (item.offset === 0xffffffff) item.offset = this.big(next);
        return;
      }
      at += 4 + size;
    }
  }

  has(name: string): boolean { return this.items.has(name); }

  /** The bytes of one file; undefined when the archive has none of that name. */
  async read(name: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const item = this.items.get(name);
    if (!item || item.folder) return undefined;
    if (item.encrypted) throw new CannotShow('It is protected with a password.');
    const allowed = Math.min(ZIP_VIEW_LIMITS.entryBytes, this.left);
    if (item.size > allowed) throw new CannotShow('It is too large to unpack here.');
    const { view, bytes } = this;
    if (item.offset + 30 > bytes.length || view.getUint32(item.offset, true) !== 0x04034b50) throw new CannotShow(DAMAGED);
    const start = item.offset + 30 + view.getUint16(item.offset + 26, true) + view.getUint16(item.offset + 28, true);
    if (start + item.compressed > bytes.length) throw new CannotShow(DAMAGED);
    const raw = bytes.subarray(start, start + item.compressed);
    if (item.method !== 0 && item.method !== 8) throw new CannotShow('It is packed in a way Autark can’t unpack.');
    // Reserve before yielding: several pictures can be requested together. Neither kind may give more than it reserved.
    if (item.method === 0 && raw.length !== item.size) throw new CannotShow(DAMAGED);
    this.left -= item.size;
    const out = item.method === 0 ? raw.slice() : await inflate(raw, item.size);
    if (out.length !== item.size) throw new CannotShow(DAMAGED);
    return out;
  }

  /** One file as text (UTF-8, or UTF-16 with its mark), without a mark at its start. */
  async text(name: string): Promise<string | undefined> {
    const bytes = await this.read(name);
    if (!bytes) return undefined;
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    return new TextDecoder(wide).decode(bytes); // drops the mark itself
  }

  /** An Office package: the relationships of the part `name` ('' for the package), targets as part names; those to the web are left out. */
  async rels(name: string): Promise<Relationship[]> {
    const cut = name.lastIndexOf('/');
    const folder = name.slice(0, Math.max(0, cut));
    const xml = await this.text(`${folder ? `${folder}/` : ''}_rels/${name.slice(cut + 1)}.rels`);
    return xml ? relationships(xml, folder) : [];
  }

  /** An Office package's main part: the one its relationships name, else the `usual` place. */
  async main(usual: string): Promise<string> {
    return (await this.rels('')).find((rel) => rel.type.endsWith('/officeDocument'))?.target ?? usual;
  }
}
