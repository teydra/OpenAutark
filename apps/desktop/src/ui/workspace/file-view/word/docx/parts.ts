// The files inside a docx: the text of one, what it refers to, and its pictures as something a browser can draw. A picture's kind
// is read from its first bytes, because the names in these files are often wrong.
// Owns: that. Never: fetches an address – a picture that only lies on the web stays an empty place – or reads what a part says.

import { attr, localName, relationships, xmlTokens } from '../../../../../shared/files/xml-scan.ts';
import type { Zip } from '../../unzip.ts';
import type { Part } from './story.ts';
import { usualPrefix } from './xml-tree.ts';

/** So many letters of a list of relationships are read: tens of thousands of links. */
const LIST = 4_000_000;

/** A part with its text, and the files it names by what they are for ("styles", "numbering"). */
export interface OpenPart extends Part { xml: string; byKind: Map<string, string> }

export async function openPart(zip: Zip, name: string): Promise<OpenPart | undefined> {
  const xml = await zip.text(name);
  if (xml === undefined) return undefined;
  const cut = name.lastIndexOf('/');
  const folder = name.slice(0, Math.max(0, cut));
  const list = (await zip.text(`${folder ? `${folder}/` : ''}_rels/${name.slice(cut + 1)}.rels`).catch(() => undefined) ?? '').slice(0, LIST);
  const part: OpenPart = { name, xml: usualPrefix(xml), files: new Map(), links: new Map(), byKind: new Map() };
  for (const { id, type, target } of relationships(list, folder)) {
    part.files.set(id, target);
    const kind = type.slice(type.lastIndexOf('/') + 1);
    if (!part.byKind.has(kind)) part.byKind.set(kind, target);
  }
  for (const token of xmlTokens(list)) { // the addresses, which `relationships` leaves out
    if (token.kind !== 'open' || localName(token.name) !== 'Relationship' || attr(token.attrs, 'TargetMode') !== 'External') continue;
    const id = attr(token.attrs, 'Id');
    const target = attr(token.attrs, 'Target');
    if (id && target) part.links.set(id, target);
  }
  return part;
}

/** A part the text can do without: undefined when it is missing or damaged. */
export const sidePart = (zip: Zip, name: string | undefined): Promise<OpenPart | undefined> => (name ? openPart(zip, name).catch(() => undefined) : Promise.resolve(undefined));

const STARTS: [type: string, at: number, bytes: number[]][] = [
  ['image/png', 0, [0x89, 0x50, 0x4e, 0x47]], ['image/jpeg', 0, [0xff, 0xd8, 0xff]], ['image/gif', 0, [0x47, 0x49, 0x46, 0x38]],
  ['image/webp', 8, [0x57, 0x45, 0x42, 0x50]], ['image/bmp', 0, [0x42, 0x4d]],
];

/** The kind of a picture a browser can draw; undefined for the others (EMF, WMF, TIFF). */
function pictureType(bytes: Uint8Array, name: string): string | undefined {
  const known = STARTS.find(([, at, start]) => start.every((byte, index) => bytes[at + index] === byte))?.[0];
  if (known) return known;
  return /\.svg$/i.test(name) || new TextDecoder().decode(bytes.subarray(0, 300)).includes('<svg') ? 'image/svg+xml' : undefined;
}

/** Reads each picture once, however often it is used. */
export function pictures(zip: Zip): (target: string) => Promise<Blob | undefined> {
  const known = new Map<string, Promise<Blob | undefined>>();
  const read = async (target: string): Promise<Blob | undefined> => {
    const bytes = await zip.read(target).catch(() => undefined);
    const type = bytes?.length ? pictureType(bytes, target) : undefined;
    return bytes && type ? new Blob([bytes], { type }) : undefined;
  };
  return (target) => {
    let found = known.get(target);
    if (!found) known.set(target, found = read(target));
    return found;
  };
}
