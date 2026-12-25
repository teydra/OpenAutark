// A saved mail (.eml) or a saved web page (.mht) as the Mail of model.ts (24.12.2026): which part is the text, which are its
// pictures and which are files the sender attached. What a mail offers twice (as a page and as plain words) is shown once;
// everything else is in the list of files. A damaged mail shows what is left of it.
// Owns: that choice. Never: unpacks an attachment before it is asked for, or cleans the page (page.ts).

import { CannotShow, textOf } from '../view-file.ts';
import { readHeaders, sentAt, type Headers } from './headers.ts';
import { lettersOf } from './letters.ts';
import { DRAWN, fileName, oneLine, type Mail, type MailFile } from './model.ts';
import { bytesOf, PARTS_MAX, readPart, sizeOf, type Budget, type Part } from './parts.ts';
import { unsealed } from './signed.ts';
import { unflow } from './text.ts';

const SIGNATURE = /^application\/(x-)?(pkcs7|pgp)-signature$/;
const SEALED = /^application\/(x-)?pkcs7-mime$/;
const FOR_OTHER_APPS = /^text\/(x-amp-html|watch-html)$/;
const LOCK = '-----BEGIN PGP MESSAGE-----';
const KNOWN = ['from', 'to', 'cc', 'subject', 'date', 'received', 'message-id', 'mime-version', 'content-type', 'return-path', 'delivered-to', 'sender', 'reply-to', 'x-mailer', 'x-unsent', 'content-location'];

const NAMELESS: Record<string, string> = { 'text/calendar': 'Invitation', 'message/delivery-status': 'Delivery report', 'text/rfc822-headers': 'Headers of the mail', 'text/html': 'Page', 'text/plain': 'Text' };

interface Piece { html: string | null; text: string | null; picture?: MailFile }
interface Sink { told: boolean; pieces: Piece[]; files: MailFile[]; locked: boolean; opened: number; budget: Budget; main: Part | null }

const isUtf8 = (bytes: Uint8Array): boolean => { try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true; } catch { return false; } };

function wordsOf(part: Part): string {
  const bytes = bytesOf(part);
  let charset = part.params.get('charset') ?? '';
  if (!charset && part.type === 'text/html') {
    const said = /charset\s{0,9}=\s{0,9}["']?\s{0,9}([\w-]{2,40})/i.exec(String.fromCharCode(...bytes.subarray(0, 2048)))?.[1] ?? '';
    if (/^iso-2022/i.test(said) || !isUtf8(bytes)) charset = said;
  }
  const words = lettersOf(bytes, charset).replace(/\r\n?/g, '\n').replace(/\0/g, '').replace(/^\ufeff/, '');
  return part.params.get('format')?.toLowerCase() === 'flowed' && part.type === 'text/plain' ? unflow(words, part.params.get('delsp')?.toLowerCase() === 'yes') : words;
}

/** A mail inside a mail goes by its subject. */
function mailName(part: Part): string {
  const bytes = bytesOf(part);
  const subject = readHeaders(bytes, 0, bytes.length).headers.text('subject');
  return `${oneLine(subject.replace(/[\\/:*?"<>|]/g, ' '), 120) || 'Mail'}.eml`;
}

function fileOf(part: Part): MailFile {
  const mail = part.type === 'message/rfc822' || part.type === 'message/global';
  const instead = NAMELESS[part.type] ?? (part.type.startsWith('image/') ? 'Picture' : 'Attachment');
  return {
    name: mail && !part.name ? mailName(part) : fileName(part.name, part.type, instead),
    mime: part.type, size: sizeOf(part), id: part.id, place: part.place, bytes: () => bytesOf(part),
  };
}

/** 2: holds a page, 1: holds plain words, 0: neither. */
const richness = (part: Part): number => part.disposition === 'attachment' ? 0 : part.type === 'text/html' ? 2 : part.type === 'text/plain' ? 1 : part.children.reduce((most, child) => Math.max(most, richness(child)), 0);

/** A page of nothing: some programs send one beside the real words. Asked only of short ones. */
const blank = (html: string): boolean => html.length < 4000 && !/<(img|svg|i?frame|input)|background|url\(/i.test(html) && !/[^\s\u200b\ufeff]/.test(html.replace(/<(style|title)\b[^]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' '));

function takeAlternatives(part: Part, sink: Sink): void {
  const best = [2, 1].map((rank) => part.children.findLast((child) => richness(child) === rank)).find((child) => child) ?? part.children[0];
  const plain = part.children.findLast((child) => child.type === 'text/plain' && child !== best && child.disposition !== 'attachment');
  for (const child of part.children) {
    if (child === best) {
      const from = sink.pieces.length;
      take(child, sink);
      const words = plain ? wordsOf(plain) : '';
      const pages = sink.pieces.slice(from);
      if (!words.trim()) continue;
      sink.told = true;
      if (pages.every((piece) => !piece.picture && !piece.text && (piece.html === null || blank(piece.html)))) sink.pieces.splice(from, pages.length, { html: null, text: words });
      else if (pages.length === 1 && pages[0]!.html !== null) pages[0]!.text = words;
    } else if (child.children.length) take(child, { ...sink, pieces: [], told: false }); // only its files
    else if (child.type !== 'text/plain' && child.type !== 'text/html' && !FOR_OTHER_APPS.test(child.type)) sink.files.push(fileOf(child));
    else if (child.disposition === 'attachment') sink.files.push(fileOf(child));
  }
}

function takeRelated(part: Part, sink: Sink): void {
  const start = (part.params.get('start') ?? '').replace(/^[\s<]+|[\s>]+$/g, '');
  const root = (start && part.children.find((child) => child.id === start)) || part.children.find((child) => richness(child) === 2) || part.children.find((child) => richness(child) === 1) || part.children[0]!;
  sink.main ??= root;
  take(root, sink);
  for (const child of part.children) if (child !== root) { if (child.children.length) take(child, sink); else if (!SIGNATURE.test(child.type)) sink.files.push(fileOf(child)); }
}

/** A sealed mail; false when it is just a file that happens to be sealed. */
function takeSealed(part: Part, sink: Sink): boolean {
  const kind = part.params.get('smime-type')?.toLowerCase() ?? '';
  if (part.name && part.name.toLowerCase() !== 'smime.p7m' && !kind) return false; // a signed invoice
  if (!SEALED.test(part.type) && part.type !== 'application/octet-stream') return false;
  const inner = unsealed(bytesOf(part));
  if (inner === 'locked' || (!inner && kind.includes('enveloped'))) { sink.locked = true; return true; }
  if (!inner || sink.opened >= 4) return false;
  const mail = readPart(inner, 0, inner.length, sink.budget);
  if (!mail.headers.has('content-type')) return false;
  sink.opened++;
  take(mail, sink);
  return true;
}

function take(part: Part, sink: Sink): void {
  const { type } = part;
  if (SIGNATURE.test(type)) return; // proof for a program, nothing for a person
  if ((SEALED.test(type) || part.name.toLowerCase() === 'smime.p7m') && takeSealed(part, sink)) return;
  if (type === 'multipart/encrypted') { sink.locked = true; return; }
  if (type === 'multipart/alternative') { takeAlternatives(part, sink); return; }
  if (type === 'multipart/related') { takeRelated(part, sink); return; }
  if (type.startsWith('multipart/')) { for (const child of part.children) take(child, sink); return; }
  // Remember this as we go: a long stretch of white space must not be read again for each file.
  if ((type === 'text/plain' || type === 'text/html') && part.disposition !== 'attachment' && !(part.name && sink.told)) {
    sink.main ??= part;
    const words = wordsOf(part);
    sink.told ||= type === 'text/html' || !!words.trim();
    sink.pieces.push(type === 'text/html' ? { html: words, text: null } : { html: null, text: words });
    return;
  }
  const file = fileOf(part);
  if (DRAWN.test(type) && part.disposition !== 'attachment') { // a photo between the words
    file.id ||= `picture-${sink.files.length + 1}@here`;
    file.listed = true;
    sink.pieces.push({ html: null, text: null, picture: file });
  }
  sink.files.push(file);
}

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The pieces as one page, when one of them is a page. */
function pageOfPieces(pieces: Piece[]): string | null {
  const pages = pieces.filter((piece) => piece.html !== null);
  if (!pages.length) return null;
  // Look up every picture in one pass, not one pass over the whole mail per picture.
  const placed = new Set<string>();
  if (pieces.some((piece) => piece.picture)) for (const page of pages) {
    for (const ref of page.html!.matchAll(/cid:([^\s"'<>()]+)/gi)) placed.add(ref[1]!.toLowerCase());
  }
  return pieces.map((piece) => {
    if (piece.html !== null) return piece.html;
    if (piece.text !== null) return piece.text.trim() ? `<div style="white-space:pre-wrap">${escaped(piece.text.trim())}</div>` : '';
    const file = piece.picture!;
    if (placed.has(file.id.toLowerCase())) { file.listed = false; return ''; } // the page places it itself
    return `<p><img src="cid:${escaped(file.id)}" alt="${escaped(file.name)}"></p>`;
  }).join('\n');
}

/** A file that is no mail inside: its words as they stand. */
function asText(bytes: Uint8Array): Mail {
  const words = textOf(bytes);
  if (words === null) throw new CannotShow('It is damaged.');
  const page = /^\s*<(!doctype html|html)[\s>]/i.test(words.slice(0, 1000));
  return { kind: 'mail', subject: '', from: [], to: [], cc: [], bcc: [], sent: null, address: '', html: page ? words : null, text: page ? null : words, encrypted: false, files: [] };
}

/** Where the mail begins: after a mark, empty lines and the "From …" line of a mailbox file. */
function beginning(bytes: Uint8Array): number {
  let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (at < bytes.length && (bytes[at] === 10 || bytes[at] === 13 || bytes[at] === 32 || bytes[at] === 9)) at++;
  if (/^>?From /.test(String.fromCharCode(...bytes.subarray(at, at + 6)))) at = bytes.indexOf(10, at) + 1 || bytes.length;
  return at;
}

const isMail = (headers: Headers): boolean => KNOWN.some((name) => headers.has(name));

/** `name`: the file's own, it tells a saved web page from a mail. */
export function parseMail(given: Uint8Array, name = ''): Mail {
  const wide = (given[0] === 0xff && given[1] === 0xfe) || (given[0] === 0xfe && given[1] === 0xff);
  const bytes = wide ? new TextEncoder().encode(textOf(given) ?? '') : given;
  const start = beginning(bytes);
  if (start >= bytes.length) throw new CannotShow('It is empty.');
  const budget = { parts: PARTS_MAX };
  const root = readPart(bytes, start, bytes.length, budget);
  const { headers } = root;
  if (!isMail(headers)) return asText(bytes);

  const sink: Sink = { told: false, pieces: [], files: [], locked: false, opened: 0, budget, main: null };
  take(root, sink);
  let html = pageOfPieces(sink.pieces);
  let text = sink.pieces.map((piece) => piece.text?.trimEnd() ?? '').filter(Boolean).join('\n\n') || null;
  const lock = text?.indexOf(LOCK) ?? -1;
  if (text && lock >= 0 && (lock === 0 || text[lock - 1] === '\n')) {
    sink.locked = true;
    text = text.slice(0, lock).trim() || null;
    if (html?.includes(LOCK)) html = null;
  }
  if (html !== null && blank(html)) html = null; // only files were sent: no empty white page

  const from = headers.people('from');
  const to = headers.people('to');
  const saved = headers.raw('snapshot-content-location').trim();
  const sender = from.some((person) => person.address);
  const page = saved !== '' || (!to.length && (/\.mht(ml)?$/i.test(name) || (!sender && root.type === 'multipart/related' && root.children.some((child) => child.place))));
  return {
    kind: page ? 'page' : 'mail',
    subject: headers.text('subject'),
    from: page ? [] : from.length ? from : headers.people('sender'),
    to, cc: headers.people('cc'), bcc: headers.people('bcc'),
    sent: sentAt(headers.raw('date')),
    address: sink.main?.place || saved || headers.text('content-location'),
    html, text, encrypted: sink.locked, files: sink.files,
  };
}
