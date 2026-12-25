// Shared parts of the Office text readers (office.ts, office-sheets.ts, office-slides.ts): the
// limits, the package (bounded ZIP entries as UTF-8 parts, a part's relationships) and the output
// lines under the character budget (blank lines collapse; the budget ends the read with "[truncated]").
// Owns: OFFICE_LIMITS, Package and Out. Never: reads files from disk or follows external relationships.

import { readEntry, zipBudget, zipEntries, type ZipBudget, type ZipEntry } from './zip.ts';
import { relationships } from '../../shared/files/xml-scan.ts';

export const OFFICE_LIMITS = {
  /** Largest document file that is opened. */
  bytes: 20 * 1024 * 1024,
  /** Characters of text kept at most (then "[truncated]"). */
  chars: 1_000_000,
  /** Rows per sheet, slides per deck. */
  rows: 20_000,
  slides: 2_000,
  /** Columns a sheet row is padded to keep its cells aligned. */
  columns: 100,
};

export class Full extends Error {}

/** Collected lines under the character budget; blank lines collapse. */
export class Out {
  readonly lines: string[] = [];
  private chars = 0;
  truncated = false;

  push(line: string): void {
    let end = line.length; // trailing spaces and tabs go (a loop: /[ \t]+$/ is quadratic on long inner runs)
    while (end > 0 && (line.charCodeAt(end - 1) === 32 || line.charCodeAt(end - 1) === 9)) end--;
    const text = end === line.length ? line : line.slice(0, end);
    if (!text.trim() && (!this.lines.length || !this.lines[this.lines.length - 1])) return;
    if (this.chars + text.length > OFFICE_LIMITS.chars) {
      let room = OFFICE_LIMITS.chars - this.chars; // keep the part that still fits, never half a surrogate pair
      if (room > 0 && (text.charCodeAt(room - 1) & 0xfc00) === 0xd800) room--;
      if (room > 0) this.lines.push(text.slice(0, room));
      this.truncated = true;
      throw new Full();
    }
    this.chars += text.length + 1;
    this.lines.push(text.trim() ? text : '');
  }

  text(): string {
    return `${this.lines.join('\n').trim()}${this.truncated ? '\n[truncated]' : ''}`;
  }
}

/** A part's text: UTF-16 when a byte order mark says so (either order), else UTF-8. */
function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString('utf16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16().toString('utf16le');
  return bytes.toString('utf8');
}

export class Package {
  readonly entries: Map<string, ZipEntry>;
  private readonly buf: Buffer;
  private readonly budget: ZipBudget = zipBudget();
  constructor(buf: Buffer) {
    this.buf = buf;
    this.entries = zipEntries(buf);
  }

  async part(name: string): Promise<string | undefined> {
    const entry = this.entries.get(name);
    if (!entry) return undefined;
    return decode(await readEntry(this.buf, entry, this.budget)).replace(/^﻿/, '');
  }

  /** Relationships of part `name` (its `_rels/<file>.rels`). */
  async rels(name: string): Promise<ReturnType<typeof relationships>> {
    const folder = folderOf(name);
    const xml = await this.part(`${folder ? `${folder}/` : ''}_rels/${name.slice(name.lastIndexOf('/') + 1)}.rels`);
    return xml ? relationships(xml, folder) : [];
  }

  /** The package's main part: the one its relationships name, else the `usual` place. */
  async main(usual: string): Promise<string> {
    return (await this.rels('')).find((rel) => rel.type.endsWith('/officeDocument'))?.target ?? usual;
  }
}

export const folderOf = (name: string) => name.slice(0, Math.max(0, name.lastIndexOf('/')));
/** One table row; a literal | is written \| , so a value is never rewritten or taken for a delimiter. */
export const cells = (row: readonly string[]) => `| ${row.map((value) => value.replaceAll('|', '\\|')).join(' | ')} |`;

