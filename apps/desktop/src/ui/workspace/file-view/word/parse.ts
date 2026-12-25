// Which reader turns a text document into the model (model.ts). The file's first bytes decide, then what is inside it, then its
// name: people rename files, and a download often has no ending at all. To add a reader: one line in READERS, in place of the
// `notYet` one. A reader gets the bytes and gives back a FlowDocument, or throws CannotShow with a plain sentence.
// Owns: that choice, and the words for a protected file. Never: reads a format itself.

import { CannotShow, extOf, type ViewFile } from '../view-file.ts';
import { settleLinks, type FlowDocument } from './model.ts';

type Bytes = Uint8Array<ArrayBuffer>;
type Read = (bytes: Bytes, file: ViewFile) => Promise<FlowDocument>;
interface Reader { fits(bytes: Bytes, name: string): boolean; read: Read }

const notYet = (sentence: string): Read => () => Promise.reject(new CannotShow(sentence));

const starts = (bytes: Bytes, head: number[]): boolean => head.every((byte, index) => bytes[index] === byte);
const isZip = (bytes: Bytes): boolean => starts(bytes, [0x50, 0x4b]);
/** The container of the old Office files; a new one that has a password is wrapped in it as well. */
const isOld = (bytes: Bytes): boolean => starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** Whether `word` stands in the bytes, each letter followed by `gap` zero bytes; looks at the first and last `reach` bytes only. */
function holds(bytes: Bytes, word: string, gap: 0 | 1, reach = 4_000_000): boolean {
  const step = gap + 1;
  const first = word.charCodeAt(0);
  const scan = (from: number, to: number): boolean => {
    for (let at = bytes.indexOf(first, from); at >= 0 && at < to; at = bytes.indexOf(first, at + 1)) {
      let index = 1;
      while (index < word.length && bytes[at + index * step] === word.charCodeAt(index) && (!gap || bytes[at + index * step - 1] === 0)) index++;
      if (index === word.length) return true;
    }
    return false;
  };
  const end = bytes.length - word.length * step + 1;
  return scan(0, Math.min(end, reach)) || (end > reach && scan(Math.max(reach, end - reach), end));
}

const isOpenDocument = (bytes: Bytes, name: string): boolean =>
  isZip(bytes) && (holds(bytes, 'mimetypeapplication/vnd.oasis.opendocument', 0, 400) || (/^(?:odt|ott)$/.test(extOf(name)) && !holds(bytes, 'word/', 0)));

const READERS: Reader[] = [
  { fits: (bytes) => isOld(bytes) && holds(bytes, 'EncryptedPackage', 1), read: notYet('It is protected with a password.') },
  { fits: (bytes) => isOld(bytes), read: notYet('It was saved by a very old program.') },
  { fits: (bytes) => starts(bytes, [0x7b, 0x5c, 0x72, 0x74, 0x66]), read: async (bytes) => (await import('./rtf.ts')).readRtf(bytes) }, // {\rtf
  { fits: isOpenDocument, read: async (bytes) => (await import('./odt.ts')).readOdt(bytes) },
  { fits: isZip, read: async (bytes) => (await import('./docx/read-docx.ts')).readDocx(bytes) },
];

export async function parseWord(bytes: Bytes, file: ViewFile): Promise<FlowDocument> {
  const reader = READERS.find((one) => one.fits(bytes, file.name));
  if (!reader) throw new CannotShow(bytes.length === 0 ? 'The file is empty.' : 'The file is damaged.');
  const doc = await reader.read(bytes, file);
  settleLinks(doc);
  return doc;
}
