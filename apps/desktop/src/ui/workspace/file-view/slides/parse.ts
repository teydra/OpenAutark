// Which reader a presentation needs (24.12.2026): its bytes say it, because a name can lie. A further reader is one line in KINDS:
// which bytes are its own, and what reads them into a Deck.
// Owns: that choice. Never: reads a slide.

import { Zip } from '../unzip.ts';
import { CannotShow } from '../view-file.ts';
import type { Deck } from './model.ts';
import { readOdp } from './odp/deck.ts';
import { shelfOf } from './pictures.ts';
import { readPptx } from './pptx/deck.ts';

interface Kind {
  /** Whether these bytes are of this kind; the first that says yes reads them. */
  fits(bytes: Uint8Array): boolean;
  read(bytes: Uint8Array<ArrayBuffer>): Promise<Deck>;
}

const begins = (bytes: Uint8Array, ...start: number[]): boolean => start.every((byte, at) => bytes[at] === byte);

const KINDS: Kind[] = [
  { fits: (bytes) => begins(bytes, 0x50, 0x4b), read: readPacked },
  { fits: (bytes) => begins(bytes, 0xd0, 0xcf, 0x11, 0xe0), read: readLocked },
];

export async function parseDeck(bytes: Uint8Array<ArrayBuffer>): Promise<Deck> {
  if (!bytes.length) throw new CannotShow('It is empty.');
  const kind = KINDS.find((one) => one.fits(bytes));
  if (!kind) throw new CannotShow('The file is damaged.');
  const deck = await kind.read(bytes);
  if (!deck.count) throw new CannotShow('There are no slides in it.');
  return deck;
}

/** A zip: PowerPoint's or OpenDocument's. */
async function readPacked(bytes: Uint8Array<ArrayBuffer>): Promise<Deck> {
  const zip = new Zip(bytes);
  if (zip.has('_rels/.rels') || zip.has('ppt/presentation.xml')) return readPptx(zip, shelfOf(zip));
  if (zip.has('content.xml') || zip.has('META-INF/manifest.xml')) return readOdp(zip, shelfOf(zip));
  throw new CannotShow('There are no slides in it.');
}

/** PowerPoint puts a presentation with a password into a file of the old kind, in a part of this name. */
async function readLocked(bytes: Uint8Array<ArrayBuffer>): Promise<Deck> {
  const name = [...'EncryptedPackage'].flatMap((letter) => [letter.charCodeAt(0), 0]);
  for (let at = bytes.indexOf(name[0]!); at >= 0; at = bytes.indexOf(name[0]!, at + 1)) {
    if (name.every((byte, place) => bytes[at + place] === byte)) throw new CannotShow('It is protected with a password.');
  }
  throw new CannotShow('Its name does not fit what is in it.');
}
