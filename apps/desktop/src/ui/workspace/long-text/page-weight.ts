// What a web page's bytes cost the frame that draws them, read once from front to back (page-text.ts cuts a large page by it).
// Elements weigh, and words do. What nobody sees weighs nothing: a script, a style, a comment, the title, and the data of a
// picture inside its tag; those often stand before a page's first word, and counted they left an empty page. A "<" with a
// letter behind it still weighs as an element in there: this reads a page more simply than a browser does, and one that is
// written to mislead it must not bring a million cells past it as "hidden".
// Owns: the weight, and where a tag is open. Never: reads a file or knows a limit's number.

/** An element weighs 1, and so do this many bytes of words. */
const WORDS = 128;
/** So many bytes behind those read have to be there already, unless the page ends: no name and no ending is seen cut in two. */
export const AHEAD = 32;

const OPEN = 0x3c; // <
const CLOSE = 0x3e; // >
const SLASH = 0x2f;
const EQUALS = 0x3d;
const DASH = 0x2d;
/** Up to their closing tag they hold nothing the frame shows: page-doc.ts takes the last three out with all their words. */
const HIDDEN = ['script', 'style', 'title', 'noscript', 'template', 'iframe'];
/** Tags that show something without a word. */
const PICTURES = ['img', 'image', 'input', 'path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline'];

const isLetter = (byte: number | undefined): boolean => byte !== undefined && ((byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a));
/** What makes a "<" a tag: a letter, "/", "!" or "?" after it, or the end of what is there; "5 < 6" is words. */
const opensTag = (next: number | undefined): boolean => next === undefined || isLetter(next) || next === SLASH || next === 0x21 || next === 0x3f;

export class PageWeight {
  /** How far the page is read. */
  at: number;
  weight = 0;
  /** Where the tag, the comment or the hidden element began that is not over at `at`; -1: in the words between them. */
  open = -1;
  /** A word or a picture stands before `at`. */
  seen = false;
  /** A script stands before `at`. */
  script = false;
  readonly #bytes: Uint8Array;
  readonly #unit: number;
  #ends = ''; // what ends the comment or the hidden element that is open
  #quote = 0; // in a tag: the quote around the value that is open
  #last = 0; // in a tag: its last byte that is no space

  /** `bytes` may still be filled while they are read. `unit`: how many of them make a letter of a tag. `first`: where the page starts, after its mark. */
  constructor(bytes: Uint8Array, unit: 1 | 2, first: number) {
    this.#bytes = bytes;
    this.#unit = unit;
    this.at = first;
  }

  /** Reads on up to `to`, or to where the page weighs `limit`. */
  read(to: number, limit: number): void {
    while (this.at < to && this.weight < limit) {
      if (this.open < 0) this.#words(Math.min(to, this.at + Math.ceil((limit - this.weight) * WORDS)));
      else if (this.#ends) this.#hidden();
      else this.#tag();
    }
  }

  #words(to: number): void {
    const next = this.#bytes.indexOf(OPEN, this.at);
    const opens = next >= 0 && next < to && opensTag(this.#bytes[next + this.#unit]);
    const end = next < 0 || next >= to ? to : opens ? next : next + 1;
    this.weight += (end - this.at) / WORDS;
    for (let at = this.at; !this.seen && at < end; at++) this.seen = this.#bytes[at]! > 0x20;
    this.at = end;
    if (!opens) return;
    if (this.#bytes[next + this.#unit] !== SLASH) this.weight++;
    this.#begin(next);
    if (this.#says(next, '<!--')) { this.#ends = '-->'; this.at += this.#unit; } // "<!-->" is a whole one
  }

  #begin(tag: number): void {
    this.open = tag;
    this.#ends = '';
    this.#quote = 0;
    this.#last = 0;
    this.at = tag + this.#unit;
  }

  #hidden(): void {
    const at = this.at;
    const byte = this.#bytes[at];
    if ((byte === OPEN || byte === DASH) && this.#says(at, this.#ends)) {
      this.#begin(at);
      if (byte === DASH) { this.open = -1; this.at = at + 3 * this.#unit; }
      return;
    }
    this.#count(at);
    this.at++;
  }

  #tag(): void {
    const byte = this.#bytes[this.at]!;
    if (this.#quote) {
      if (byte === this.#quote) this.#quote = this.#last = 0;
      else this.#count(this.at);
    } else if (byte === CLOSE) this.#close();
    else if ((byte === 0x22 || byte === 0x27) && this.#last === EQUALS) this.#quote = byte;
    else if (byte > 0x20) this.#last = byte;
    this.at++;
  }

  /** The tag's own end: what it opens is hidden, shows something by itself, or is words again. */
  #close(): void {
    const hides = this.#last === SLASH ? undefined : HIDDEN.find((name) => this.#named(name));
    if (hides) { this.#ends = `</${hides}`; this.script ||= hides === 'script'; return; }
    this.seen ||= PICTURES.some((name) => this.#named(name));
    this.open = -1;
  }

  /** What may be an element although it seems hidden. */
  #count(at: number): void {
    if (this.#bytes[at] === OPEN && isLetter(this.#bytes[at + this.#unit])) this.weight++;
  }

  /** Is this the name of the open tag? */
  #named(name: string): boolean {
    const from = this.open + this.#unit;
    const after = this.#bytes[from + name.length * this.#unit]!;
    return (after <= 0x20 || after === SLASH || after === CLOSE) && this.#says(from, name);
  }

  /** Do these small letters stand at `from`, large or small? */
  #says(from: number, words: string): boolean {
    for (let nr = 0; nr < words.length; nr++) {
      const byte = this.#bytes[from + nr * this.#unit];
      if ((isLetter(byte) ? byte! | 0x20 : byte) !== words.charCodeAt(nr)) return false;
    }
    return true;
  }
}
