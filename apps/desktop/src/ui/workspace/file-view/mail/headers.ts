// The lines above a mail and above each of its parts (24.12.2026): a line folded over several, a value with its parameters (also a
// file's name in pieces, RFC 2231), a list of people, a date. Mail programs break every one of these rules, so each reader
// takes what is there and gives '' for the rest.
// Owns: reading those lines. Never: a part's body.

import { asciiBytes, decodeWords, joined, lettersOf, wordAt } from './letters.ts';
import { oneLine, type MailAddress } from './model.ts';

/** The most header bytes one part has here; a real one stays far under it. */
const HEADER_MAX = 1024 * 1024;
const PEOPLE_MAX = 5000;

export class Headers {
  private readonly values = new Map<string, string[]>();
  add(name: string, value: string): void {
    const key = name.trim().toLowerCase();
    const list = this.values.get(key);
    if (list) list.push(value); else this.values.set(key, [value]);
  }
  has(name: string): boolean { return this.values.has(name); }
  /** The first line of that name as it is written, unfolded; '' for none. */
  raw(name: string): string { return this.values.get(name)?.[0] ?? ''; }
  /** Its words, decoded. */
  text(name: string): string { return oneLine(decodeWords(this.raw(name)), 4000); }
  /** Everybody in all lines of that name. */
  people(name: string): MailAddress[] { return people((this.values.get(name) ?? []).join(', ')); }
}

/** Whether a line starts like "Name:"; its name holds no space. */
function named(bytes: Uint8Array, at: number, end: number): boolean {
  let i = at;
  while (i < end && bytes[i]! > 32 && bytes[i]! < 127 && bytes[i] !== 58) i++;
  if (i === at) return false;
  while (i < end && (bytes[i] === 32 || bytes[i] === 9)) i++;
  return bytes[i] === 58;
}

/** The headers from `start`, and where the body begins. A line that is no header ends them even without the empty line. */
export function readHeaders(bytes: Uint8Array, start: number, end: number): { headers: Headers; body: number } {
  const headers = new Headers();
  let at = start;
  let stop = start;
  let body = end;
  while (at < end) {
    let next = bytes.indexOf(10, at);
    next = next < 0 || next >= end ? end : next + 1;
    let last = next;
    while (last > at && (bytes[last - 1] === 10 || bytes[last - 1] === 13)) last--;
    if (last === at) { body = next; break; }
    const folded = bytes[at] === 32 || bytes[at] === 9;
    if ((!folded && !named(bytes, at, last)) || (folded && stop === start) || next - start > HEADER_MAX) { body = at; break; }
    stop = last;
    at = next;
  }
  let name = '';
  let value: string[] = [];
  for (const line of lettersOf(bytes.subarray(start, stop)).split('\n')) {
    const words = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (words.startsWith(' ') || words.startsWith('\t')) { value.push(words.replace('\t', ' ')); continue; }
    if (name) headers.add(name, value.join('').trim());
    const colon = words.indexOf(':');
    name = colon < 0 ? '' : words.slice(0, colon);
    value = [words.slice(colon + 1)];
  }
  if (name) headers.add(name, value.join('').trim());
  return { headers, body };
}

function percentBytes(text: string): Uint8Array {
  const packed = new TextEncoder().encode(text);
  const out: number[] = [];
  for (let i = 0; i < packed.length; i++) {
    const code = packed[i] === 37 ? /^[0-9a-f]{2}$/i.exec(String.fromCharCode(packed[i + 1] ?? 0, packed[i + 2] ?? 0)) : null;
    if (code) { out.push(parseInt(code[0], 16)); i += 2; } else out.push(packed[i]!);
  }
  return new Uint8Array(out);
}

/** "text/plain; charset=utf-8; name*0*=…" as its value in small letters and its parameters, each put together from its pieces. */
export function withParams(line: string): { value: string; params: Map<string, string> } {
  const text = line.slice(0, 64 * 1024);
  const semi = text.indexOf(';');
  const value = (semi < 0 ? text : text.slice(0, semi)).trim().toLowerCase();
  const params = new Map<string, string>();
  const pieces = new Map<string, { index: number; packed: boolean; text: string }[]>();
  let at = semi < 0 ? text.length : semi + 1;
  while (at < text.length) {
    const equals = text.indexOf('=', at);
    if (equals < 0) break;
    const name = text.slice(text.lastIndexOf(';', equals) >= at ? text.lastIndexOf(';', equals) + 1 : at, equals).trim().toLowerCase();
    at = equals + 1;
    while (text[at] === ' ') at++;
    const found: string[] = [];
    if (text[at] === '"') {
      for (at++; at < text.length && text[at] !== '"'; at++) {
        if (text[at] === '\\' && (text[at + 1] === '"' || text[at + 1] === '\\')) at++; // any other: a Windows path
        found.push(text[at]!);
      }
      const next = text.indexOf(';', at);
      at = next < 0 ? text.length : next + 1;
    } else {
      const next = text.indexOf(';', at);
      found.push(text.slice(at, next < 0 ? text.length : next).trim());
      at = next < 0 ? text.length : next + 1;
    }
    const star = /^([^*]+)\*(?:(\d{1,4})(\*)?)?$/.exec(name); // name*, name*0, name*0*
    if (!star) { if (name && !params.has(name)) params.set(name, found.join('')); continue; }
    const list = pieces.get(star[1]!) ?? [];
    list.push({ index: Number(star[2] ?? 0), packed: star[2] === undefined || star[3] === '*', text: found.join('') });
    pieces.set(star[1]!, list);
  }
  for (const [name, list] of pieces) {
    list.sort((a, b) => a.index - b.index);
    const [, charset = '', first] = /^([^']{0,80})'[^']{0,80}'([^]*)$/.exec(list[0]!.packed ? list[0]!.text : '') ?? [];
    if (first !== undefined) list[0]!.text = first;
    params.set(name, lettersOf(joined(list.map((piece) => (piece.packed ? percentBytes(piece.text) : new TextEncoder().encode(piece.text)))), charset || 'utf-8'));
  }
  return { value, params };
}

/** Everybody in a From, To or Cc line. A group without members ("undisclosed-recipients:;") stays as its name. */
export function people(line: string): MailAddress[] {
  const all: MailAddress[] = [];
  let words = '';
  let quoted = false;
  let address: string | null = null;
  let aside = '';
  let group = '';
  let grouped = 0;
  const lastClose = line.lastIndexOf(')'); // a line of a million "(" is not searched to its end each time
  const add = () => {
    const bare = address === null && words.includes('@');
    const mail = oneLine(bare ? words : address ?? '', 400);
    let name = oneLine(decodeWords(bare ? aside : words || aside), 400);
    if (name.length > 1 && name.startsWith("'") && name.endsWith("'")) name = name.slice(1, -1).trim();
    if (name.toLowerCase() === mail.toLowerCase()) name = '';
    if (name || mail) { all.push(mail.includes('@') ? { name, address: mail } : { name: name || mail, address: '' }); grouped++; }
    words = ''; address = null; aside = '';
  };
  for (let i = 0; i < line.length && all.length < PEOPLE_MAX; i++) {
    const sign = line[i]!;
    if (quoted) {
      if (sign === '\\' && i + 1 < line.length) words += line[++i]!;
      else if (sign === '"') quoted = false;
      else words += sign;
      continue;
    }
    const word = sign === '=' && line[i + 1] === '?' ? wordAt(line, i) : '';
    if (word) { words += word; i += word.length - 1; continue; }
    if (sign === '"') quoted = true;
    else if (sign === '<') {
      const end = line.indexOf('>', i);
      address = line.slice(i + 1, end < 0 ? line.length : end);
      if (end < 0) break;
      i = end;
    } else if (sign === '(') { // "a@b.example (Anna)"
      const end = i > lastClose ? -1 : line.indexOf(')', i);
      if (end < 0) { words += sign; continue; }
      aside = line.slice(i + 1, end);
      i = end;
    } else if (sign === ',') add();
    // a group's name is short; without that limit each ":" would search all the words before it again
    else if (sign === ':' && address === null && words.length < 400 && !words.includes('@')) { group = words.trim(); words = ''; grouped = 0; }
    else if (sign === ';') {
      add();
      if (group && !grouped) all.push({ name: oneLine(decodeWords(group), 400), address: '' });
      group = '';
    } else words += sign;
  }
  add();
  return all;
}

/** Zones the date reader of the web view does not know by their letters. */
const ZONES: Record<string, string> = { CET: '+0100', MEZ: '+0100', MET: '+0100', CEST: '+0200', MESZ: '+0200', MEST: '+0200', BST: '+0100', WET: '+0000', WEST: '+0100', EET: '+0200', EEST: '+0300' };

/** A Date line in milliseconds, or its own words when they are no date, or null when it is empty. */
export function sentAt(line: string): number | string | null {
  const words = oneLine(line, 200);
  if (!words) return null;
  const plain = words.replace(/\([^()]*\)/g, ' ').trim().replace(/ ([A-Z]{3,4})$/, (whole, zone: string) => (ZONES[zone] ? ` ${ZONES[zone]}` : whole));
  const ms = Date.parse(plain);
  return Number.isFinite(ms) && ms > 0 && ms < 4_102_444_800_000 ? ms : words;
}

/** A parameter's bytes are plain letters: what a boundary is compared with. */
export const boundaryBytes = (params: Map<string, string>): Uint8Array => asciiBytes(params.get('boundary') ?? '');
