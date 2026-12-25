// How a mail packs bytes and letters (24.12.2026): base64 and quoted-printable, the letters a part says it is written in and what
// to do when it says nothing or something wrong, and the encoded words of a header line (a subject with an umlaut).
// Every function walks its input once and takes damage as it comes: a broken sign costs that sign, not the mail.
// Owns: these decoders. Never: knows a mail's parts or headers.

const NONE = 255;
const SIX = new Uint8Array(256).fill(NONE);
[...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].forEach((sign, value) => { SIX[sign.charCodeAt(0)] = value; });
SIX[45] = 62; SIX[95] = 63; // "-" and "_": the web's own spelling, some senders use it

export function fromBase64(packed: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor(packed.length / 4) * 3 + 3);
  let at = 0;
  let held = 0;
  let count = 0;
  for (let i = 0; i < packed.length; i++) {
    const six = SIX[packed[i]!]!;
    if (six === NONE) {
      if (packed[i] === 61 && count) { // "=": the group ends early; another may follow it
        if (count >= 2) out[at++] = held >> (count * 6 - 8);
        if (count === 3) out[at++] = held >> 2;
        held = 0; count = 0;
      }
      continue;
    }
    held = (held << 6) | six;
    if (++count === 4) { out[at++] = held >> 16; out[at++] = held >> 8; out[at++] = held; held = 0; count = 0; }
  }
  if (count >= 2) out[at++] = held >> (count * 6 - 8);
  if (count === 3) out[at++] = held >> 2;
  return out.slice(0, at);
}

const hex = (byte: number | undefined): number => {
  if (byte === undefined) return -1;
  if (byte >= 48 && byte <= 57) return byte - 48;
  const letter = byte | 32;
  return letter >= 97 && letter <= 102 ? letter - 87 : -1;
};

/** `word`: in a header line, where "_" is a space. */
export function fromQuoted(packed: Uint8Array, word = false): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(packed.length);
  let at = 0;
  for (let i = 0; i < packed.length; i++) {
    const byte = packed[i]!;
    if (word && byte === 95) { out[at++] = 32; continue; }
    if (byte !== 61) { out[at++] = byte; continue; }
    const high = hex(packed[i + 1]);
    const low = hex(packed[i + 2]);
    if (high >= 0 && low >= 0) { out[at++] = high * 16 + low; i += 2; continue; }
    let next = i + 1; // "=" at the end of a line: the line goes on
    while (packed[next] === 32 || packed[next] === 9) next++;
    if (packed[next] === 13 && packed[next + 1] === 10) i = next + 1;
    else if (packed[next] === 10 || packed[next] === 13) i = next;
    else if (next < packed.length) out[at++] = 61;
  }
  return out.slice(0, at);
}

/** Names mail programs use for letters that TextDecoder knows by another one. */
const ALSO: Record<string, string> = {
  latin9: 'iso-8859-15', 'latin-9': 'iso-8859-15', 'latin-1': 'windows-1252', ansi: 'windows-1252', 'windows1252': 'windows-1252', 'cp-1252': 'windows-1252', 'win-1252': 'windows-1252',
  cp65001: 'utf-8', 'utf_8': 'utf-8', 'utf-8n': 'utf-8', cp932: 'shift_jis', cp936: 'gbk', cp949: 'euc-kr', cp950: 'big5', 'x-mac-roman': 'macintosh',
};
/** Said, but no help: the sender did not know, or claims plain English letters. */
const UNSAID = /^(|(us-)?ascii|ansi_x3[\w.-]*|7bit|8bit|binary|default|none|unknown[\w-]*|x-unknown)$/;

/** Bytes in the letters `charset` names; without a usable name UTF-8 when they are that, else Windows' Western letters. */
export function lettersOf(bytes: Uint8Array, charset = ''): string {
  const said = charset.trim().toLowerCase();
  const name = ALSO[said] ?? said;
  if (!UNSAID.test(name)) {
    try {
      const decoder = new TextDecoder(name);
      const text = decoder.decode(bytes);
      // called UTF-8 without one letter of it above 127 that reads: it is not
      if (decoder.encoding !== 'utf-8' || !text.includes('\ufffd') || /[\u0080-\ufffc]/.test(text)) return text;
    } catch { /* no such letters here */ }
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

export const asciiBytes = (text: string): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
};

export function joined(pieces: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of pieces) { out.set(piece, at); at += piece.length; }
  return out;
}

const WORD = /=\?([^?\s]{1,80})\?([bBqQ])\?([^?]*)\?=/g;

/** The encoded word at `at` ("=?utf-8?B?…?="), whole; '' for none. A comma in one ends no address. */
export function wordAt(text: string, at: number): string {
  const word = /=\?[^?\s]{1,80}\?[bBqQ]\?[^?]*\?=/y;
  word.lastIndex = at;
  return word.exec(text)?.[0] ?? '';
}

/** A header's words. Neighbours are joined as bytes first: a letter may be split between two of them. */
export function decodeWords(text: string): string {
  if (!text.includes('=?')) return text;
  const out: string[] = [];
  let at = 0;
  let held: { charset: string; bytes: Uint8Array[] } | null = null;
  const flush = () => { if (held) out.push(lettersOf(joined(held.bytes), held.charset)); held = null; };
  for (const match of text.matchAll(WORD)) {
    const between = text.slice(at, match.index);
    const charset = match[1]!.split('*')[0]!.toLowerCase(); // "utf-8*de": the language after the star
    const packed = asciiBytes(match[3]!);
    const bytes = match[2]!.toLowerCase() === 'b' ? fromBase64(packed) : fromQuoted(packed, true);
    const next: boolean = held !== null && !between.trim(); // the space between two words belongs to the packing
    if (next && held!.charset === charset) held!.bytes.push(bytes);
    else {
      flush();
      if (!next) out.push(between);
      held = { charset, bytes: [bytes] };
    }
    at = match.index + match[0].length;
  }
  flush();
  out.push(text.slice(at));
  return out.join('');
}
