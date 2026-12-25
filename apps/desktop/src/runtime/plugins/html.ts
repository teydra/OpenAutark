// Reads HTML the way a browser does, as far as a plugin's page needs it: its tags with their attributes, where each stands
// in the text, and the raw text inside <script>, <style> and the like (a tag written in there is no tag). Tolerant: broken
// markup gives the tags that can be told, never an error. Nothing is built into a tree or written back, so whoever changes
// a tag cuts exactly that piece out of the text and leaves every other character as the author wrote it.
// Owns: this reading and the two directions of an attribute's text. Never: loads anything or knows what a tag means.

export interface Attribute {
  name: string;
  /** Its text with &amp; and the like already read; undefined: written without a value. */
  value?: string;
  /** Where it stands in the text, name to closing quote. */
  start: number;
  end: number;
}

export interface Tag {
  /** Lower case. */
  name: string;
  closing: boolean;
  start: number;
  /** Right behind its `>`. */
  end: number;
  attributes: Attribute[];
  /** An element with raw text: that text, and where the whole element ends. */
  raw?: { text: string; end: number };
}

const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'iframe', 'xmp', 'noembed', 'noframes']);
const NAMED = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }));

/** An attribute's or a title's text as a browser reads it. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));?/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name) return NAMED.get(name.toLowerCase()) ?? whole;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Text for between two double quotes. */
export function encodeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** Every tag of `html`, in order. */
export function* tagsOf(html: string): Generator<Tag> {
  let at = 0;
  while ((at = html.indexOf('<', at)) !== -1) {
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 2);
      if (end === -1) return;
      at = end + 3;
      continue;
    }
    const open = /<(\/?)([a-z][^\s/>]*)/iy;
    open.lastIndex = at;
    const match = open.exec(html);
    if (!match) {
      if (!/^<[!?/]/.test(html.slice(at, at + 2))) { at++; continue; }
      at = html.indexOf('>', at);
      if (at === -1) return; // no tag can end behind here
      continue;
    }
    const tag: Tag = { name: match[2].toLowerCase(), closing: match[1] === '/', start: at, end: 0, attributes: [] };
    const end = attributes(html, open.lastIndex, tag.attributes);
    if (end === undefined) return; // the text ends inside the tag: a browser drops it too
    tag.end = end;
    at = end;
    if (!tag.closing && RAW.has(tag.name)) {
      const close = new RegExp(`</${tag.name}(?=[\\s/>])[^>]*>?`, 'gi');
      close.lastIndex = end;
      const found = close.exec(html);
      const stop = found ? found.index : html.length;
      tag.raw = { text: html.slice(end, stop), end: found ? close.lastIndex : html.length };
      at = tag.raw.end;
    }
    yield tag;
  }
}

/** Reads a tag's attributes from `at` on; the place behind its `>`, or undefined when there is none. */
function attributes(html: string, at: number, into: Attribute[]): number | undefined {
  const item = /[\s/]*([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*))?)?/y;
  const seen = new Set<string>();
  for (;;) {
    item.lastIndex = at;
    const match = item.exec(html);
    if (!match) {
      const rest = /[\s/="']*>/y;
      rest.lastIndex = at;
      if (rest.test(html)) return rest.lastIndex;
      const end = html.indexOf('>', at);
      return end === -1 ? undefined : end + 1;
    }
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4];
    if (!seen.has(name)) { // of a doubled attribute the first one counts
      seen.add(name);
      const start = at + match[0].search(/[^\s/]/);
      into.push({ name, start, end: item.lastIndex, ...(value !== undefined ? { value: decodeEntities(value) } : {}) });
    }
    at = item.lastIndex;
  }
}
