// 24.12.2026 (the owner, a PDF invoice on his phone: "Autark can't show this kind of file"): every kind of file opens in the
// Media tab. The views work on bytes, not on a stored file's id, so an entry of a zip or a mail's attachment opens in the
// same view as the file itself. Which view: by the name and type first, and for a file neither says anything about, by its
// first bytes – whatever reads as text is shown as text, whatever its ending.
// A file is a stranger's: a view runs no script of it, fetches nothing it names, and stops at its limits.
// Owns: ViewFile, the props of a view, the choice of the view and CannotShow. Never: the DOM, or reads a whole file.

import { isHtmlFile } from '../../../shared/files/html-page.ts';
import { textKind, viewKind } from '../media-facts.ts';

/** One file to show, wherever its bytes came from. */
export interface ViewFile {
  name: string;
  mime: string;
  blob: Blob;
}

/** What each view gets (file-view/<Name>.tsx, default export). `onOpen`: shows a file found inside this one, with a way back. */
export interface ViewProps {
  file: ViewFile;
  onOpen(inner: ViewFile): void;
}

/** This file cannot be drawn: the message is one plain sentence for the person, e.g. "It is protected with a password." */
export class CannotShow extends Error {
  constructor(message: string) { super(message); this.name = 'CannotShow'; }
}

export type ViewName =
  | 'image' | 'video' | 'audio' | 'pdf' | 'html' | 'markdown' | 'text'
  | 'word' | 'sheet' | 'slides' // Office and OpenDocument, one view each
  | 'old-office' // .doc .xls .ppt and Outlook's .msg: Microsoft's compound files
  | 'mail' | 'cards' // .eml; calendar entries and contacts
  | 'archive' | 'book' | 'font' // lists, previews in a package, reading and type specimens
  | 'picture'; // a picture the web view has no decoder for (HEIC, TIFF)

const BY_EXT: Record<string, ViewName> = Object.create(null);
const put = (view: ViewName, list: string) => { for (const ext of list.split(' ')) BY_EXT[ext] = view; };
put('word', 'docx docm dotx dotm odt ott rtf');
put('sheet', 'xlsx xlsm xltx xltm ods ots csv tsv');
put('slides', 'pptx pptm ppsx ppsm potx potm odp otp');
put('old-office', 'doc dot xls xlt ppt pps pot msg');
put('mail', 'eml mht mhtml');
put('cards', 'ics ical ifb vcs vcf vcard');
put('book', 'epub');
put('font', 'ttf otf woff woff2');
put('archive', 'zip tar gz tgz 7z rar jar apk aab ipa xapk cbz pages numbers key docset nupkg vsix whl war');
put('picture', 'heic heif tif tiff');

const BY_MIME: Record<string, ViewName> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word',
  'application/vnd.oasis.opendocument.text': 'word',
  'application/rtf': 'word', 'text/rtf': 'word',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'sheet',
  'application/vnd.oasis.opendocument.spreadsheet': 'sheet',
  'text/csv': 'sheet', 'text/tab-separated-values': 'sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'slides',
  'application/vnd.oasis.opendocument.presentation': 'slides',
  'application/msword': 'old-office', 'application/vnd.ms-excel': 'old-office',
  'application/vnd.ms-powerpoint': 'old-office', 'application/vnd.ms-outlook': 'old-office',
  'message/rfc822': 'mail', 'multipart/related': 'mail',
  'text/calendar': 'cards', 'text/vcard': 'cards', 'text/x-vcard': 'cards',
  'application/zip': 'archive', 'application/x-zip-compressed': 'archive', 'application/epub+zip': 'book', 'application/java-archive': 'archive',
  'application/x-tar': 'archive', 'application/gzip': 'archive', 'application/x-gzip': 'archive',
  'application/vnd.rar': 'archive', 'application/x-7z-compressed': 'archive', 'application/vnd.comicbook+zip': 'archive',
  'application/vnd.apple.pages': 'archive', 'application/vnd.apple.numbers': 'archive', 'application/vnd.apple.keynote': 'archive',
  'font/ttf': 'font', 'font/otf': 'font', 'font/woff': 'font', 'font/woff2': 'font',
  'application/vnd.android.package-archive': 'archive',
  'image/heic': 'picture', 'image/heif': 'picture', 'image/tiff': 'picture',
};

export const extOf = (name: string): string => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** The view the name and type say; null when neither says one (then viewOf looks at the bytes). The name wins: a mail or a chat often calls everything octet-stream. */
export function viewFor(mime: string, name: string): ViewName | null {
  const type = mime.toLowerCase().split(';')[0]!.trim();
  const named = BY_EXT[extOf(name)] ?? (Object.hasOwn(BY_MIME, type) ? BY_MIME[type] : undefined);
  if (named) return named;
  const kind = viewKind(mime, name);
  if (kind !== 'file') return kind;
  const text = textKind(mime, name);
  return text === 'plain' ? 'text' : text;
}

const HEAD = 4096;
const at = (bytes: Uint8Array, offset: number, text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  return true;
};

/** The view a file's first bytes say; null for bytes nothing here draws. */
export function viewByBytes(head: Uint8Array): ViewName | null {
  if (at(head, 0, '%PDF-')) return 'pdf';
  if (at(head, 0, '\x1f\x8b') || at(head, 257, 'ustar') || at(head, 0, 'Rar!\x1a\x07') || at(head, 0, '7z\xbc\xaf\x27\x1c')) return 'archive';
  if (at(head, 0, 'PK\x03\x04') || at(head, 0, 'PK\x05\x06')) return 'archive';
  if (at(head, 0, '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return 'old-office';
  if (at(head, 0, '{\\rtf')) return 'word';
  if (at(head, 0, '\x89PNG') || at(head, 0, '\xff\xd8\xff') || at(head, 0, 'GIF8') || (at(head, 0, 'RIFF') && at(head, 8, 'WEBP')) || (at(head, 0, 'BM') && head[6] === 0 && head[7] === 0)) return 'image';
  if (at(head, 0, 'II*\0') || at(head, 0, 'MM\0*')) return 'picture';
  if (at(head, 4, 'ftyp')) return /^(hei|hev|mif1|msf1)/.test(String.fromCharCode(...head.subarray(8, 12))) ? 'picture' : at(head, 8, 'avif') ? 'image' : at(head, 8, 'M4A') ? 'audio' : 'video';
  if (at(head, 0, '\x1a\x45\xdf\xa3')) return 'video';
  if (at(head, 0, 'OggS') || at(head, 0, 'fLaC') || at(head, 0, 'ID3') || (at(head, 0, 'RIFF') && at(head, 8, 'WAVE'))) return 'audio';
  if (at(head, 0, 'BEGIN:VCARD') || at(head, 0, 'BEGIN:VCALENDAR')) return 'cards';
  return textOf(head, true) === null ? null : 'text';
}

/** The view of `file`: what its name and type say, else what its bytes say; null when nothing here draws it. */
export async function viewOf(file: ViewFile): Promise<ViewName | null> {
  const named = viewFor(file.mime, file.name);
  if (named) return named;
  const head = new Uint8Array(await file.blob.slice(0, HEAD).arrayBuffer());
  const view = viewByBytes(head);
  return view === 'text' && isHtmlFile(file.mime, file.name) ? 'html' : view;
}

/**
 * Bytes as the text they are: UTF-8, UTF-16 with its mark, else Windows' Western letters (an older German .txt); null when
 * they are no text – a control character no text holds. `head`: only the start is here, so a letter cut at the end is no error.
 */
export function textOf(bytes: Uint8Array, head = false): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const look = Math.min(bytes.length, 64 * 1024);
  for (let i = 0; i < look; i++) {
    const byte = bytes[i]!;
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13 && byte !== 12 && byte !== 27 && byte !== 8) return null;
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: head }); } catch { /* not UTF-8 */ }
  // no UTF-8: Western text has few letters above 127 – mostly such bytes are data, not words
  let high = 0;
  for (let i = 0; i < look; i++) if (bytes[i]! > 127) high++;
  return high > look * 0.3 ? null : new TextDecoder('windows-1252').decode(bytes);
}

/** Prefer the built-in view for a known format. Plain text and Markdown keep their editor (the system app for desktop attachments). */
export function prefersViewer(mime: string, name: string): boolean {
  const view = viewFor(mime, name);
  return view !== null && view !== 'text' && view !== 'markdown';
}
