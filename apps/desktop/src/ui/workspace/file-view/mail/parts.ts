// A mail as the tree of its parts (24.12.2026): each part is its headers and where its bytes lie in the file, nothing is copied
// or unpacked here. Boundaries are often broken: one that is never closed runs to the end, one that is named wrongly or not at
// all is found by its shape (a line of dashes with a "Content-…" line under it).
// Owns: finding the parts and unpacking one's bytes. Never: decides what the person sees.

import { boundaryBytes, readHeaders, withParams, type Headers } from './headers.ts';
import { decodeWords, fromBase64, fromQuoted } from './letters.ts';

const DEPTH_MAX = 12;
/** Parts taken apart; a mail beyond it keeps the rest as one file, so nothing is missing. */
export const PARTS_MAX = 3000;

export interface Part {
  headers: Headers;
  /** "text/html", in small letters. */
  type: string;
  params: Map<string, string>;
  /** "attachment", "inline" or ''. */
  disposition: string;
  /** The file name it gives, '' for none. */
  name: string;
  id: string;
  place: string;
  source: Uint8Array;
  start: number;
  end: number;
  children: Part[];
}

export interface Budget { parts: number }

const startsWith = (bytes: Uint8Array, at: number, words: string): boolean => {
  for (let i = 0; i < words.length; i++) if (((bytes[at + i] ?? 0) | 32) !== words.charCodeAt(i)) return false;
  return true;
};
const lineEnd = (bytes: Uint8Array, at: number, end: number): number => {
  const next = bytes.indexOf(10, at);
  return next < 0 || next >= end ? end : next + 1;
};
const lineWords = (bytes: Uint8Array, at: number, next: number): number => {
  let last = next;
  while (last > at && (bytes[last - 1] === 10 || bytes[last - 1] === 13 || bytes[last - 1] === 32 || bytes[last - 1] === 9)) last--;
  return last;
};

/** The first line of dashes that has a "Content-…" line under it: what the parts are divided by, whatever the header says. */
function dividerIn(bytes: Uint8Array, start: number, end: number): Uint8Array | null {
  for (let at = start; at < end;) {
    const next = lineEnd(bytes, at, end);
    if (bytes[at] === 45 && bytes[at + 1] === 45 && startsWith(bytes, next, 'content-')) {
      const words = bytes.subarray(at + 2, lineWords(bytes, at, next));
      if (words.length) return words;
    }
    at = next;
  }
  return null;
}

/** Where each part between the lines "--divider" lies. */
function divide(bytes: Uint8Array, start: number, end: number, divider: Uint8Array, most: number): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  let open = -1;
  for (let at = start; at < end;) {
    const next = lineEnd(bytes, at, end);
    let same = bytes[at] === 45 && bytes[at + 1] === 45;
    for (let i = 0; same && i < divider.length; i++) same = bytes[at + 2 + i] === divider[i];
    if (same) {
      const rest = at + 2 + divider.length;
      const last = lineWords(bytes, Math.min(rest, next), next);
      const closes = last - rest === 2 && bytes[rest] === 45 && bytes[rest + 1] === 45;
      if (closes || last <= rest) {
        // the line break before the divider belongs to it, not to the part
        if (open >= 0) found.push({ start: open, end: Math.max(open, bytes[at - 1] === 10 ? at - (bytes[at - 2] === 13 ? 2 : 1) : at) });
        open = closes ? -1 : next;
        if (found.length >= most) return open >= 0 ? [...found, { start: open, end }] : found;
      }
    }
    at = next;
  }
  if (open >= 0 && open < end) found.push({ start: open, end }); // never closed
  return found;
}

/** The part whose headers begin at `start`. `inDigest`: its type is a mail when it names none. */
export function readPart(source: Uint8Array, start: number, end: number, budget: Budget = { parts: PARTS_MAX }, depth = 0, inDigest = false): Part {
  const { headers, body } = readHeaders(source, start, end);
  budget.parts--;
  const content = withParams(headers.raw('content-type'));
  const shown = withParams(headers.raw('content-disposition'));
  const type = content.value.split(/[\s,]/)[0]!; // "text/html charset=utf-8", its semicolon forgotten
  const part: Part = {
    headers,
    type: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : type && type !== 'text' ? 'application/octet-stream' : inDigest ? 'message/rfc822' : 'text/plain',
    params: content.params,
    disposition: shown.value.split(/\s/)[0]!,
    name: decodeWords(shown.params.get('filename') || shown.params.get('name') || content.params.get('name') || content.params.get('filename') || ''),
    id: headers.raw('content-id').replace(/^[\s<]+|[\s>]+$/g, ''),
    place: headers.text('content-location').replace(/\s+/g, ''),
    source, start: body, end, children: [],
  };
  const many = part.type.startsWith('multipart/');
  if (!many && (depth > 0 || content.value)) return part;
  // no type at all, yet the body is divided: its header was lost on the way
  const named = boundaryBytes(part.params);
  let pieces = named.length ? divide(source, body, end, named, budget.parts) : [];
  if (!pieces.length) {
    const divider = dividerIn(source, body, end);
    pieces = divider ? divide(source, body, end, divider, budget.parts) : [];
  }
  if (!pieces.length || depth >= DEPTH_MAX) {
    if (many) part.type = 'text/plain'; // divided by nothing: its words as they are
    return part;
  }
  if (!many) part.type = 'multipart/mixed';
  for (const piece of pieces) {
    if (budget.parts <= 0) {
      part.children.push({ ...part, type: 'text/plain', params: new Map(), disposition: 'attachment', name: 'Rest of this mail.txt', id: '', place: '', start: piece.start, end: pieces.at(-1)!.end, children: [] });
      break;
    }
    part.children.push(readPart(source, piece.start, piece.end, budget, depth + 1, part.type === 'multipart/digest'));
  }
  return part;
}

const packing = (part: Part): string => part.children.length || part.type.startsWith('multipart/') ? '' : withParams(part.headers.raw('content-transfer-encoding')).value;

/** A part's bytes, unpacked: always a copy of their own, so they outlive the file. */
export function bytesOf(part: Part): Uint8Array<ArrayBuffer> {
  const packed = part.source.subarray(part.start, part.end);
  const how = packing(part);
  return how === 'base64' ? fromBase64(packed) : how === 'quoted-printable' ? fromQuoted(packed) : packed.slice();
}

/** How many bytes that will be, without unpacking a large one. */
export function sizeOf(part: Part): number {
  const { source, start } = part;
  const last = lineWords(source, start, part.end);
  const how = packing(part);
  if (how === 'quoted-printable') return last - start > 1024 * 1024 ? last - start : bytesOf(part).length;
  if (how !== 'base64') return part.end - start;
  const line = lineEnd(source, start, last) - start; // every line but the last is as long as the first
  const breaks = line && line < last - start ? Math.floor((last - start - 1) / line) * (source[start + line - 2] === 13 ? 2 : 1) : 0;
  const filled = source[last - 1] === 61 ? (source[last - 2] === 61 ? 2 : 1) : 0;
  return Math.max(0, Math.floor(((last - start - breaks - filled) * 3) / 4));
}
