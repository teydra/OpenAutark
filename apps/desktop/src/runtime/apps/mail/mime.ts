// B-053 track D: reading one RFC 5322 message – headers (unfolded, encoded words decoded), multipart/* nested up to
// 12 levels, base64 / quoted-printable / 7bit / 8bit bodies, charsets, and what an agent reads: every readable part in
// order (of alternatives text/plain, else text/html as plain text) and the attachments (name, type, size – no content).
// A truncated message (a size-limited fetch) parses as far as it goes.
// Owns: this parse (pure). Never: returns an attachment's bytes, or treats a message text as an instruction.

import { decodeBase64, decodeCharset, decodeQuotedPrintable, decodeWords, headerParams, htmlToText, parseAddressList, type MailAddress } from './mime-text.ts';

export interface MailAttachment { name: string; type: string; size: number }

export interface ParsedMail {
  /** Lower-case header name → unfolded raw values (not decoded). */
  headers: Map<string, string[]>;
  subject: string;
  from: MailAddress[];
  to: MailAddress[];
  cc: MailAddress[];
  replyTo: MailAddress[];
  date?: string;
  messageId?: string;
  inReplyTo?: string;
  references: string[];
  /** The readable text; text/html is turned into plain text. */
  text: string;
  /** Some of the text came from an HTML part. */
  fromHtml: boolean;
  attachments: MailAttachment[];
}

const MAX_DEPTH = 12;

interface Entity { headers: Map<string, string[]>; body: Buffer }

function splitEntity(raw: Buffer): Entity {
  let at = raw.indexOf('\r\n\r\n');
  let skip = 4;
  const lf = raw.indexOf('\n\n');
  if (lf >= 0 && (at < 0 || lf < at)) { at = lf; skip = 2; }
  // A part without headers starts with the empty line that ends them.
  if (raw[0] === 10) { at = 0; skip = 1; } else if (raw[0] === 13 && raw[1] === 10) { at = 0; skip = 2; }
  const head = (at < 0 ? raw : raw.subarray(0, at)).toString('latin1');
  const body = at < 0 ? Buffer.alloc(0) : raw.subarray(at + skip);
  const headers = new Map<string, string[]>();
  let current = '';
  const flush = () => {
    const colon = current.indexOf(':');
    if (colon > 0) {
      const name = current.slice(0, colon).trim().toLowerCase();
      // Raw header bytes may be UTF-8 (RFC 6532); latin1 kept them 1:1, so re-read them as UTF-8 when valid.
      const value = latin1Utf8(current.slice(colon + 1)).trim(); // trim only now: byte A0 ends "à"
      headers.set(name, [...(headers.get(name) ?? []), value]);
    }
    current = '';
  };
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && current) current += ` ${line.trimStart()}`;
    else { flush(); current = line; }
  }
  flush();
  return { headers, body };
}

function latin1Utf8(text: string): string {
  if (!/[\x80-\xff]/.test(text)) return text;
  const decoded = Buffer.from(text, 'latin1').toString('utf8');
  return decoded.includes('�') ? text : decoded;
}

const first = (headers: Map<string, string[]>, name: string): string | undefined => headers.get(name)?.[0];

function decodeBody(entity: Entity): Buffer {
  const encoding = (first(entity.headers, 'content-transfer-encoding') ?? '').trim().toLowerCase();
  if (encoding === 'base64') return decodeBase64(entity.body.toString('latin1'));
  if (encoding === 'quoted-printable') return decodeQuotedPrintable(entity.body.toString('latin1'));
  return entity.body;
}

function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const text = body.toString('latin1');
  const delimiter = `--${boundary}`;
  const parts: Buffer[] = [];
  let pos = text.startsWith(delimiter) ? 0 : text.indexOf(`\n${delimiter}`);
  if (pos < 0) return parts;
  for (;;) {
    const lineStart = text[pos] === '\n' ? pos + 1 : pos;
    const afterDelimiter = lineStart + delimiter.length;
    if (text.startsWith('--', afterDelimiter)) break; // closing delimiter
    const contentStart = text.indexOf('\n', afterDelimiter);
    if (contentStart < 0) break;
    const next = text.indexOf(`\n${delimiter}`, contentStart);
    const end = next < 0 ? text.length : next;
    const chunk = text.slice(contentStart + 1, end).replace(/\r$/, '');
    parts.push(Buffer.from(chunk, 'latin1'));
    if (next < 0) break; // truncated message: the last part as far as it goes
    pos = next;
  }
  return parts;
}

interface Body { text: string; html: boolean }

/** One body out of a multipart's: of alternatives the best one with content (plain first), else all with content. */
function readable(bodies: Body[], alternative: boolean): Body | undefined {
  const full = bodies.filter((b) => b.text.trim());
  if (alternative) return full.find((b) => !b.html) ?? full[0] ?? bodies[0];
  if (full.length < 2) return full[0] ?? bodies[0];
  return { text: full.map((b) => b.text).join('\n\n'), html: full.some((b) => b.html) };
}

/** The readable body of an entity; its attachments, and those of every part below it, are added to the list. */
function walk(entity: Entity, attachments: MailAttachment[], depth: number): Body | undefined {
  const type = headerParams(first(entity.headers, 'content-type') ?? 'text/plain');
  const disposition = headerParams(first(entity.headers, 'content-disposition') ?? '');
  const mime = type.value || 'text/plain';
  if (mime.startsWith('multipart/') && type.params.boundary && depth < MAX_DEPTH && disposition.value !== 'attachment') {
    const bodies = splitMultipart(entity.body, type.params.boundary).flatMap((part) => walk(splitEntity(part), attachments, depth + 1) ?? []);
    return readable(bodies, mime === 'multipart/alternative');
  }
  const name = disposition.params.filename ?? type.params.name;
  const isText = mime === 'text/plain' || mime === 'text/html';
  if (disposition.value === 'attachment' || (name && !isText) || (!isText && !mime.startsWith('multipart/'))) {
    const size = decodeBody(entity).length;
    attachments.push({ name: name ?? (mime === 'message/rfc822' ? 'message.eml' : 'attachment'), type: mime, size });
    return;
  }
  if (!isText) return;
  const text = decodeCharset(decodeBody(entity), type.params.charset ?? 'utf-8');
  return mime === 'text/html' ? { text: htmlToText(text), html: true } : { text, html: false };
}

/** Message identifiers of an ID header; RFC 5322 comments (nested, with quoted pairs) hold no identifiers. */
function ids(value: string | undefined): string[] {
  let depth = 0;
  let plain = '';
  for (let i = 0; i < (value?.length ?? 0); i++) {
    const c = value![i]!;
    if (depth > 0 && c === '\\') i++;
    else if (c === '(') depth++;
    else if (c === ')' && depth > 0) depth--;
    else if (depth === 0) plain += c;
  }
  return plain.match(/<[^<>\s]+>/g) ?? [];
}

export function parseMessage(raw: Buffer): ParsedMail {
  const root = splitEntity(raw);
  const attachments: MailAttachment[] = [];
  const body = walk(root, attachments, 0);
  const h = root.headers;
  return {
    headers: h,
    subject: decodeWords(first(h, 'subject') ?? ''),
    from: parseAddressList(first(h, 'from')),
    to: parseAddressList(h.get('to')?.join(', ')),
    cc: parseAddressList(h.get('cc')?.join(', ')),
    replyTo: parseAddressList(first(h, 'reply-to')),
    date: first(h, 'date'),
    messageId: ids(first(h, 'message-id'))[0],
    inReplyTo: ids(first(h, 'in-reply-to'))[0],
    references: ids(first(h, 'references')),
    text: (body?.text ?? '').replace(/\r\n/g, '\n'),
    fromHtml: body?.html ?? false,
    attachments,
  };
}

/** A one-line preview of a text (whitespace collapsed, quoted lines dropped), at most `max` characters. */
export function snippet(text: string, max = 200): string {
  const flat = text.split('\n').filter((line) => !line.startsWith('>')).join(' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
