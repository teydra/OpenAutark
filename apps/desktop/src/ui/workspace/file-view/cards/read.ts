// Contacts and calendars share their folded lines, but a very old phone can even change the alphabet between lines.
// Owns: unpacking the lines and grouping them by entry. Never: follows an address, runs an alarm or imports an entry.

import { asciiBytes, fromQuoted, lettersOf } from '../mail/letters.ts';
import { CannotShow } from '../view-file.ts';

export const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ENTRIES = 10000;
const MAX_FIELDS = 100000;
const MAX_LINES = 400000;

export interface Field {
  name: string;
  group: string;
  params: Map<string, string>;
  value: string;
}
export interface Entry {
  kind: string;
  fields: Field[];
  cancelled: boolean;
  search: string;
  limited: boolean;
}

export function plain(value: string): string {
  return value.replace(/\\([nN\\,;:])/g, (_, c: string) => c.toLowerCase() === 'n' ? '\n' : c).trim();
}

// Split before unescaping: a semicolon in a street name need not start the next part of the address.
export function pieces(value: string): string[] {
  const parts: string[] = [];
  let at = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') i++;
    else if (value[i] === ';') { parts.push(plain(value.slice(at, i))); at = i + 1; }
  }
  parts.push(plain(value.slice(at)));
  return parts;
}

// One code unit per byte until after unfolding. Some writers even fold in the middle of a UTF-8 letter.
function packed(bytes: Uint8Array): string {
  if (bytes[0] === 255 && bytes[1] === 254 || bytes[0] === 254 && bytes[1] === 255) {
    bytes = new TextEncoder().encode(new TextDecoder(bytes[0] === 255 ? 'utf-16le' : 'utf-16be').decode(bytes));
  }
  const lines: string[] = [];
  const bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
  for (let i = bom ? 3 : 0; i < bytes.length; i += 8192) lines.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return lines.join('');
}

function* unfolded(text: string): Generator<string> {
  let chunks: string[] = [];
  let quoted = false;
  let picture = false;
  let count = 0;
  for (const [line] of text.matchAll(/[^\r\n]+/g)) {
    if (++count > MAX_LINES) throw new CannotShow('There are too many lines to read here.');
    const last = chunks.at(-1);
    const folded = line[0] === ' ' || line[0] === '\t';
    if (quoted && last?.endsWith('=')) {
      chunks[chunks.length - 1] = last.slice(0, -1);
      chunks.push(folded ? line.slice(1) : line);
    } else if (chunks.length && (folded || picture && !line.includes(':'))) {
      chunks.push(folded ? line.slice(1) : line);
    } else {
      if (chunks.length) yield chunks.join('');
      chunks = [line];
      const head = line.slice(0, 4096).split(':', 1)[0];
      quoted = /\bquoted-printable\b/i.test(head);
      picture = /^(?:[\w-]+\.)?photo;/i.test(head) && /\bbase64\b/i.test(head);
    }
  }
  if (chunks.length) yield chunks.join('');
}

function field(line: string): Field | null {
  let quote = false;
  let at = 0;
  const keys: string[] = [];
  for (let i = 0; i < line.length && i <= 4096; i++) {
    const c = line[i];
    if (c === '"') quote = !quote;
    if (quote || c !== ':' && c !== ';') continue;
    keys.push(trimmed(line.slice(at, i)));
    at = i + 1;
    if (keys.length > 48) return null;
    if (c !== ':') continue;
    const keyName = keys.shift()!.toUpperCase();
    const dot = keyName.lastIndexOf('.');
    const name = keyName.slice(dot + 1);
    const group = dot < 0 ? '' : keyName.slice(0, dot);
    const params = new Map<string, string>();
    const types: string[] = [];
    for (const key of keys) {
      const eq = key.indexOf('=');
      const param = eq < 0 ? 'TYPE' : key.slice(0, eq).trim().toUpperCase();
      const raw = trimmed(key.slice(eq + 1)).replace(/^"(.*)"$/, '$1');
      if (param === 'TYPE') types.push(raw);
      else params.set(param, /[^\x00-\x7f]/.test(raw) ? lettersOf(asciiBytes(raw)) : raw);
    }
    if (types.length) params.set('TYPE', types.join(','));
    let value = line.slice(at);
    const qp = /^(?:quoted-printable|q)$/i.test(params.get('ENCODING') ?? '') || types.some((t) => /^quoted-printable$/i.test(t));
    if (qp || /[^\x00-\x7f]/.test(value)) {
      const bytes = asciiBytes(value);
      value = lettersOf(qp ? fromQuoted(bytes) : bytes, params.get('CHARSET'));
    }
    return { name, group: group.trim(), params, value: value.trim() };
  }
  return null;
}

// These are still raw bytes: the second half of an "à" is no space to cut off.
const trimmed = (raw: string) => raw.replace(/^[ \t]+|[ \t]+$/g, '');

const kinds = new Set(['VCARD', 'VEVENT', 'VTODO', 'VFREEBUSY', 'VJOURNAL']);

export function parseCards(bytes: Uint8Array): { entries: Entry[]; limited: boolean } {
  if (bytes.length > MAX_BYTES) throw new CannotShow('This file is too large to read here.');
  const entries: Entry[] = [];
  let current: Entry | undefined;
  let depth = 0;
  let cancel = false;
  let calendarStart = 0;
  let remaining = MAX_FIELDS;
  let limited = false;
  for (const line of unfolded(packed(bytes))) {
    const item = field(line);
    if (!item) { limited = true; continue; }
    const { name, value } = item;
    if (name === 'BEGIN') {
      const kind = value.toUpperCase();
      if (current) { depth++; continue; }
      if (kind === 'VCALENDAR') { calendarStart = entries.length; cancel = false; }
      if (!kinds.has(kind)) continue;
      if (entries.length >= MAX_ENTRIES) { limited = true; break; }
      current = { kind, cancelled: cancel, fields: [], search: '', limited: false };
    } else if (name === 'END') {
      if (depth) { depth--; continue; }
      if (!current) { if (value.toUpperCase() === 'VCALENDAR') { calendarStart = entries.length; cancel = false; } continue; }
      if (current.kind !== value.toUpperCase()) { limited = true; current = undefined; continue; }
      if (current.fields.length) {
        current.search = current.fields.filter((f) => f.name !== 'PHOTO').map((f) => plain(f.value) + ' ' + (f.params.get('CN') ?? '')).join(' ').toLowerCase();
        entries.push(current);
      } else limited = true;
      current = undefined;
    } else if (!current) {
      if (name === 'METHOD' && value.toUpperCase() === 'CANCEL' && !cancel) {
        cancel = true;
        for (let i = calendarStart; i < entries.length; i++) entries[i].cancelled = true;
      }
    } else if (!depth && value && name !== 'VERSION' && name !== 'PRODID' && name !== 'UID' && name !== 'REV') {
      if (--remaining < 0) { limited = true; break; }
      if (current.fields.length >= 500 || value.length > (name === 'PHOTO' ? 3_000_000 : 32_768)) current.limited = true;
      else current.fields.push(item);
    }
  }
  if (!entries.length) throw new CannotShow('There are no complete entries to show.');
  return { entries, limited: limited || !!current };
}
