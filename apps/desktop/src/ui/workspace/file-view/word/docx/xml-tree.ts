// A docx part as small trees: the reader asks an element for its children in any order, which a stream of tags cannot answer. The
// body is handed out child by child (one paragraph, one table), so a long document never stands in memory twice.
// Owns: the tree, how deep and how large it may go and how much is looked at in all, looking things up in it, and the way docx writes switches and lengths. Never: knows what an
// element means, except where the words of too deep a place are kept.

import { attr, xmlTokens } from '../../../../../shared/files/xml-scan.ts';

export interface Elem { name: string; attrs: string; kids: (Elem | string)[] }

/** Deeper than any real document, so that no walk of the tree runs out of stack. What stands below it keeps its words (`Below`). */
const DEPTH = 200;

/** So many elements and texts one tree may hold: a table with about 26,000 cells as Word writes them. */
const TREE = 450_000;
/** So many children one document may have looked at. Every walk over a tree counts, so whatever a file holds, reading it ends. */
const LOOKS = 40_000_000;
/** Reading one tag or text out of a part takes as long as so many looks, and as so many when a tree begins with it. */
const TOKEN = 6;
const START = 24;

let looks = LOOKS;
let short = false;

/** A reader calls it once for each document. Two that are read at the same time share what is left. */
export function startLooking(most = LOOKS): void { looks = most; short = false; }

/** Whether a limit ended a tree or a walk since then: the document is shown as far as it was read. */
export const endedEarly = (): boolean => short;

function spend(many: number): boolean {
  looks -= many;
  if (looks >= 0) return true;
  short = true;
  return false;
}

const make = (name: string, attrs: string): Elem => ({ name, attrs, kids: [] });

/** Text past DEPTH: plain paragraphs in the nearest cell or box above, one after the other. */
class Below {
  private readonly home: Elem;
  private line: Elem | undefined;
  private words: Elem | undefined;
  constructor(stack: Elem[]) {
    let at = stack.length - 1;
    while (at > 0 && stack[at].name !== 'w:tc' && stack[at].name !== 'w:txbxContent') at--;
    this.home = stack[at];
  }
  open(name: string): void {
    this.words = undefined;
    if (name === 'w:p') this.line = undefined;
    if (name !== 'w:t') return;
    if (!this.line) { this.line = make('w:p', ''); this.home.kids.push(this.line); }
    this.words = make('w:t', ' xml:space="preserve"');
    this.line.kids.push({ name: 'w:r', attrs: '', kids: [this.words] });
  }
  text(text: string): void { this.words?.kids.push(text); }
}

/** The children of every `<container>` as trees, one at a time (a broken file may have two bodies); without `container` the root element itself. */
export function* treesIn(xml: string, container?: string): Generator<Elem> {
  let inside = container === undefined;
  const stack: Elem[] = [];
  let over = 0; // open elements past DEPTH
  let below: Below | undefined;
  let size = 0; // of the tree being built
  for (const token of xmlTokens(xml)) {
    if (!spend(stack.length ? TOKEN : START)) break;
    if (!inside) { if (token.kind === 'open' && token.name === container && !token.empty) inside = true; continue; }
    const parent = stack[stack.length - 1];
    if (!parent) size = 0; else if (token.kind !== 'close' && ++size > TREE) { short = true; break; }
    if (token.kind === 'text') { if (below) below.text(token.text); else parent?.kids.push(token.text); continue; }
    if (token.kind === 'open') {
      if (stack.length === DEPTH && !token.empty) { over++; below ??= new Below(stack); below.open(token.name); continue; }
      if (below) continue; // an empty element down there says nothing
      const one = make(token.name, token.attrs);
      parent?.kids.push(one);
      if (!token.empty) stack.push(one); else if (!parent) yield one;
      continue;
    }
    if (over > 0) { if (--over === 0) below = undefined; continue; }
    if (!parent) { if (token.name === container) inside = false; continue; }
    if (parent.name !== token.name) { // a stray end tag: closes up to its start when there is one, else nothing
      let at = stack.length - 1;
      while (at >= 0 && stack[at].name !== token.name) at--;
      if (at < 0) { spend(stack.length); continue; }
      const [first] = stack.splice(at);
      if (at === 0) yield first;
      continue;
    }
    stack.pop();
    if (stack.length === 0) yield parent;
  }
  if (stack.length) yield stack[0]; // the part ends too early, or a limit is reached: what came is shown
}

export function rootOf(xml: string | undefined): Elem {
  if (xml) for (const root of treesIn(xml)) return root;
  return make('', '');
}

export function* elems(of: Elem | undefined, name?: string): Generator<Elem> {
  if (of) for (const kid of of.kids) {
    if (!spend(1)) return;
    if (typeof kid !== 'string' && (name === undefined || kid.name === name)) yield kid;
  }
}

export function kid(of: Elem | undefined, name: string): Elem | undefined {
  for (const one of elems(of, name)) return one;
  return undefined;
}

/** The elements of `all` in order, but in place of those that only wrap others what stands in them. The open ones are a list, so a
 *  step costs the same however many stand around it. */
export function* unwrapped(all: Iterator<Elem, unknown>, wraps: (one: Elem) => boolean): Generator<Elem> {
  const open = [all];
  while (open.length) {
    const next = open[open.length - 1].next();
    if (next.done) open.pop();
    else if (wraps(next.value)) open.push(elems(next.value));
    else yield next.value;
  }
}

/** Every element called `name` anywhere below, in order. */
export function* deep(of: Elem | undefined, name: string): Generator<Elem> {
  const open = [elems(of)];
  while (open.length) {
    const next = open[open.length - 1].next();
    if (next.done) { open.pop(); continue; }
    if (next.value.name === name) yield next.value;
    open.push(elems(next.value));
  }
}

export const first = (of: Elem | undefined, name: string): Elem | undefined => deep(of, name).next().value ?? undefined;

export const at = (of: Elem | undefined, name: string): string | undefined => (of ? attr(of.attrs, name) : undefined);

/** `w:val` of the child `name`. */
export const val = (of: Elem | undefined, name: string): string | undefined => at(kid(of, name), 'w:val');

export function textIn(of: Elem | undefined): string {
  let out = '';
  for (const one of of?.kids ?? []) {
    if (!spend(1)) break;
    out += typeof one === 'string' ? one : textIn(one);
  }
  return out;
}

/** A switch as an attribute's value: absent means on. */
export const isOn = (raw: string | undefined): boolean => raw === undefined || !/^(?:0|false|off|none)$/i.test(raw);

/** A switch element (`<w:b/>`, `<w:b w:val="0"/>`); undefined when it is not there, so that a style can answer. */
export function toggle(of: Elem | undefined, name: string): boolean | undefined {
  const one = kid(of, name);
  return one ? isOn(at(one, 'w:val')) : undefined;
}

const UNITS: Record<string, number> = { pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12, pi: 12, px: 0.75, emu: 1 / 12_700 };

/** A length in points: a bare number counts `per` to the point (20 for the usual twentieths), or it names its unit ("2.5cm"). */
export function points(raw: string | undefined, per = 20): number | undefined {
  const match = raw === undefined ? null : /^\s*(-?\d{1,9}(?:\.\d{1,9})?)\s*([a-z]{2,3})?\s*$/i.exec(raw);
  if (!match) return undefined;
  if (!match[2]) return Number(match[1]) / per;
  const unit = UNITS[match[2].toLowerCase()];
  return unit === undefined ? undefined : Number(match[1]) * unit;
}

const MAIN = /\sxmlns:([A-Za-z_][\w.-]{0,30})\s*=\s*["'](?:http:\/\/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|http:\/\/purl\.oclc\.org\/ooxml\/wordprocessingml\/main)["']/;

/** Some programs write `ns0:p` where everyone else writes `w:p`; the readers ask for `w:` only. */
export function usualPrefix(xml: string): string {
  const prefix = MAIN.exec(xml.slice(0, 20_000))?.[1];
  if (!prefix || prefix === 'w') return xml;
  return xml.replaceAll(`<${prefix}:`, '<w:').replaceAll(`</${prefix}:`, '</w:').replaceAll(` ${prefix}:`, ' w:');
}
