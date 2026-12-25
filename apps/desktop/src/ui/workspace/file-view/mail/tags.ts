// A mail's HTML walked tag by tag (24.12.2026), once and in plain letters, so it runs in a test without a page and never hangs on a
// crafted mail. The walk only puts the mail's own pictures in and leaves remote ones out; what is safe to show is decided after
// it, by HtmlPage's cleaning and its policy.
// Owns: that walk. Never: decides what is safe.

import { decodeEntities } from '../../../../shared/files/xml-scan.ts';

const encoded = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const space = (sign: string | undefined): boolean => sign === ' ' || sign === '\n' || sign === '\t' || sign === '\r' || sign === '\f';

/** One opening or closing tag; what `set` and `drop` change is written out again, any other tag stays as it is. */
export class Tag {
  readonly name: string;
  readonly closes: boolean;
  changed = false;
  private readonly values = new Map<string, string | null>(); // as written, entities and all
  constructor(name: string, closes: boolean) { this.name = name; this.closes = closes; }
  read(name: string, raw: string | null): void { if (!this.values.has(name)) this.values.set(name, raw); }
  has(name: string): boolean { return this.values.has(name); }
  get(name: string): string { return decodeEntities(this.values.get(name) ?? ''); }
  set(name: string, value: string): void { this.values.set(name, encoded(value)); this.changed = true; }
  drop(name: string): void { if (this.values.delete(name)) this.changed = true; }
  style(more: string): void { const own = this.get('style').trim(); this.set('style', own ? `${own.replace(/;$/, '')};${more}` : more); }
  toString(): string {
    const parts = [...this.values].map(([name, raw]) => (raw === null ? ` ${name}` : ` ${name}="${raw.replace(/"/g, '&quot;')}"`));
    return `<${this.closes ? '/' : ''}${this.name}${parts.join('')}>`;
  }
}

function readTag(html: string, open: number): { tag: Tag; end: number } {
  const closes = html[open + 1] === '/';
  let at = open + (closes ? 2 : 1);
  const from = at;
  while (at < html.length && !space(html[at]) && html[at] !== '>' && html[at] !== '/') at++;
  const tag = new Tag(html.slice(from, at).toLowerCase(), closes);
  for (;;) {
    while (space(html[at]) || html[at] === '/') at++;
    if (at >= html.length) return { tag, end: html.length };
    if (html[at] === '>') return { tag, end: at + 1 };
    const start = at++; // a stray "=" belongs to the name
    while (at < html.length && !space(html[at]) && html[at] !== '>' && html[at] !== '/' && html[at] !== '=') at++;
    const name = html.slice(start, at).toLowerCase();
    while (space(html[at])) at++;
    if (html[at] !== '=') { tag.read(name, null); continue; }
    at++;
    while (space(html[at])) at++;
    const quote = html[at] === '"' || html[at] === "'" ? html[at]! : '';
    const value = quote ? at + 1 : at;
    if (quote) { const close = html.indexOf(quote, value); at = close < 0 ? html.length : close; } else while (at < html.length && !space(html[at]) && html[at] !== '>') at++;
    tag.read(name, html.slice(value, at));
    if (quote) at++;
  }
}

/** Elements whose content is not HTML. */
const RAW = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

export interface Walk {
  /** An opening or closing tag: null leaves it out, a text stands in its place, undefined keeps it (with its changes). */
  tag(tag: Tag): string | null | undefined;
  /** The rules of a <style>. */
  style(css: string): string;
  /** Words between two tags, entities and all; asked only while `listening`. */
  words(text: string): void;
  listening: boolean;
}

/** `html` with what `walk` changes. Stops before the opening tag number `most`: `cut` says so. */
export function walkHtml(html: string, walk: Walk, most: number): { html: string; cut: boolean } {
  const out: string[] = [];
  let at = 0;
  let count = 0;
  const words = (to: number) => { if (to > at) { const text = html.slice(at, to); out.push(text); if (walk.listening) walk.words(text); } at = to; };
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) break;
    const next = html[open + 1] ?? '';
    if (next === '!' || next === '?') { // a comment (also Outlook's own conditions), a doctype
      words(open);
      const close = html.startsWith('<!--', open) ? html.indexOf('-->', open + 2) + 2 : html.indexOf('>', open);
      at = close < open + 2 ? html.length : close + 1;
      continue;
    }
    if (!/[a-z]/i.test(next === '/' ? html[open + 2] ?? '' : next)) { words(open + 1); continue; }
    words(open);
    if (next !== '/' && ++count > most) return { html: out.join(''), cut: true };
    const { tag, end } = readTag(html, open);
    at = end;
    let inner = '';
    const raw = !tag.closes && RAW.has(tag.name);
    if (raw) {
      const closing = new RegExp(`</${tag.name}[\\s/>]`, 'gi');
      closing.lastIndex = end;
      const close = closing.exec(html)?.index ?? html.length;
      inner = html.slice(end, close);
      const after = html.indexOf('>', close);
      at = after < 0 ? html.length : after + 1;
    }
    const said = walk.tag(tag);
    if (tag.name === 'style' && raw) { const css = walk.style(inner); if (css.trim()) out.push(`<style${tag.has('media') ? ` media="${encoded(tag.get('media'))}"` : ''}>${css}</style>`); continue; }
    if (said === null) continue;
    if (said !== undefined) out.push(said);
    else if (raw) { if (tag.name === 'textarea') out.push(`${tag}${inner}</textarea>`); }
    else out.push(tag.changed ? String(tag) : html.slice(open, end));
  }
  words(html.length);
  return { html: out.join(''), cut: false };
}
