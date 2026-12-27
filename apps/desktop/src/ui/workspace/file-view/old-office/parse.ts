// An attachment's suffix is a hint, not its format. Old Office containers identify themselves by
// their streams. Many exports labelled .xls are really a web page, delimited text or a new workbook, and
// many labelled .doc a web page packed like a mail (MHTML: what Confluence and Word's "single file" write).
// Owns: picking a reader for an old Office attachment. Never: guesses a password or sends a file away.

import type { Mail } from '../mail/model.ts';
import type { Workbook } from '../sheet/model.ts';
import type { Deck } from '../slides/model.ts';
import { CannotShow, extOf, textOf, viewByBytes, type ViewFile } from '../view-file.ts';
import type { FlowDocument } from '../word/model.ts';
import { bad, locked, type Bytes } from './binary.ts';
import { compound, stream } from './cfb.ts';
import { readDoc } from './doc.ts';
import { readMsg } from './msg.ts';
import { readPpt } from './ppt.ts';
import { readXls } from './xls.ts';

type Page =
  | { kind: 'word'; doc: FlowDocument }
  | { kind: 'sheet'; book: Workbook }
  | { kind: 'slides'; deck: Deck }
  | { kind: 'mail'; mail: Mail }
  | { kind: 'html' | 'text' };

export async function parseOld(bytes: Bytes, file: ViewFile): Promise<Page> {
  const head = bytes.subarray(0, 4096);
  const kind = viewByBytes(head);
  if (kind === 'old-office') {
    const disk = compound(bytes);
    if (stream(disk, 'EncryptedPackage') || stream(disk, 'EncryptedSummary')) locked();
    const book = stream(disk, 'Workbook') ?? stream(disk, 'Book');
    if (book) return { kind: 'sheet', book: await readXls(book) };
    if (stream(disk, 'WordDocument')) return { kind: 'word', doc: readDoc(disk) };
    if (stream(disk, 'PowerPoint Document')) return { kind: 'slides', deck: readPpt(disk) };
    if (stream(disk, '__properties_version1.0')) return { kind: 'mail', mail: await readMsg(disk) };
    return bad();
  }
  const ext = extOf(file.name);
  const packed = bytes[0] === 80 && bytes[1] === 75;
  if (kind === 'word' || (packed && (ext === 'doc' || ext === 'dot'))) {
    return { kind: 'word', doc: await (await import('../word/parse.ts')).parseWord(bytes, file) };
  }
  if (packed && /^(ppt|pps|pot)$/.test(ext)) return { kind: 'slides', deck: await (await import('../slides/parse.ts')).parseDeck(bytes) };
  const start = kind === 'text' ? textOf(head, true) ?? '' : '';
  if (/progid="(?:Excel\.Sheet|Word\.Document)"|<(?:\w+:)?(?:Workbook|wordDocument)[\s>]/.test(start)) throw new CannotShow('It was saved in an old XML format.');
  const first = start.trimStart().split(/\r?\n[ \t]*\r?\n/, 1)[0]; // a mail names its parts here; a note may only quote one of the lines
  if (!first.startsWith('<') && /^MIME-Version:/im.test(first) && /^Content-Type:/im.test(first)) {
    return { kind: 'mail', mail: (await import('../mail/parse-mail.ts')).parseMail(bytes, file.name + '.mht') };
  }
  if (/<(?:!doctype\s+html|html|head|body|table|tr)\b/i.test(start)) return { kind: 'html' };
  if ((packed || kind === 'text') && (ext === 'xls' || ext === 'xlt')) {
    return { kind: 'sheet', book: await (await import('../sheet/parse.ts')).parseWorkbook(bytes, file) };
  }
  if (bytes.length && kind === 'text' && (ext === 'doc' || ext === 'dot')) return { kind: 'text' };
  return bad();
}
