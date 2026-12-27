// Which reader a table's file needs (24.12.2026): its first bytes say it, because a name can lie - shops send plain text called
// .xlsx, and a phone calls everything "octet-stream". A further reader is one line in KINDS: how its bytes begin, and what
// reads them into a Workbook.
// Owns: that choice. Never: reads a cell.

import { Zip } from '../unzip.ts';
import { CannotShow, type ViewFile } from '../view-file.ts';
import { readCsv } from './csv.ts';
import { languageOf, type Language } from './language.ts';
import type { Workbook } from './model.ts';
import { readOds } from './ods.ts';
import { readXlsx } from './xlsx.ts';

interface Kind {
  /** Whether these bytes are of this kind; the first that says yes reads them. */
  fits(bytes: Uint8Array): boolean;
  read(bytes: Uint8Array<ArrayBuffer>, language: Language): Promise<Workbook>;
}

const begins = (bytes: Uint8Array, ...start: number[]): boolean => start.every((byte, at) => bytes[at] === byte);

const KINDS: Kind[] = [
  { fits: (bytes) => begins(bytes, 0x50, 0x4b, 3, 4) || begins(bytes, 0x50, 0x4b, 5, 6), read: readPacked },
  { fits: (bytes) => begins(bytes, 0xd0, 0xcf, 0x11, 0xe0), read: readLocked },
  { fits: () => true, read: readCsv },
];

export function parseWorkbook(bytes: Uint8Array<ArrayBuffer>, _file?: ViewFile, tag: string = navigator.language): Promise<Workbook> {
  if (!bytes.length) throw new CannotShow('It is empty.');
  return KINDS.find((kind) => kind.fits(bytes))!.read(bytes, languageOf(tag));
}

/** A zip: Excel's or OpenDocument's. */
async function readPacked(bytes: Uint8Array<ArrayBuffer>, language: Language): Promise<Workbook> {
  const zip = new Zip(bytes);
  if (zip.has('[Content_Types].xml')) return readXlsx(zip, language);
  if (zip.has('content.xml') || zip.has('META-INF/manifest.xml')) return readOds(zip, language);
  throw new CannotShow('It is not a table.');
}

/** Excel puts a workbook with a password into a file of the old kind, in a part of this name. */
async function readLocked(bytes: Uint8Array<ArrayBuffer>): Promise<Workbook> {
  const name = [...'EncryptedPackage'].flatMap((letter) => [letter.charCodeAt(0), 0]);
  for (let at = bytes.indexOf(name[0]); at >= 0; at = bytes.indexOf(name[0], at + 1)) {
    if (name.every((byte, place) => bytes[at + place] === byte)) throw new CannotShow('It is protected with a password.');
  }
  throw new CannotShow('Its name does not fit what is in it.');
}
