// One XML part of a presentation as a small tree. A slide takes most of its look from its layout and its master, so a reader
// goes back and forth between three parts; tokens alone (xml-scan.ts) would mean three passes for every shape. Names lose their
// prefix, attributes keep theirs. Bounded in elements and depth: what lies beyond is dropped and `cut` says so.
// Owns: the tree and the small questions asked of it. Never: knows what an element means.

import { attr, localName, resolvePart, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import type { Zip } from '../unzip.ts';
import { SLIDE_LIMITS } from './model.ts';

export interface El {
  /** Without its prefix; '' is a piece of text. */
  name: string;
  attrs: string;
  kids: El[];
  text: string;
}

const DEEPEST = 200;
/** Elements whose blanks are part of the words. */
const WORDS = new Set(['t', 'p', 'h', 'span', 'a']);

export function treeOf(xml: string, most = SLIDE_LIMITS.nodes): { root: El; cut: boolean } {
  const top: El = { name: '', attrs: '', kids: [], text: '' };
  const open: El[] = [top];
  let nodes = 0;
  let deeper = 0; // open elements below DEEPEST, not kept
  let cut = false;
  for (const token of xmlTokens(xml)) {
    if (token.kind === 'close') {
      if (deeper) deeper--;
      else if (open.length > 1) open.pop();
      continue;
    }
    if (deeper) { if (token.kind === 'open' && !token.empty) deeper++; continue; }
    const parent = open[open.length - 1]!;
    if (token.kind === 'text') {
      if (!WORDS.has(parent.name) && !token.text.trim()) continue;
      parent.kids.push({ name: '', attrs: '', kids: [], text: token.text });
    } else {
      const el: El = { name: localName(token.name), attrs: token.attrs, kids: [], text: '' };
      if (open.length > DEEPEST) { cut = true; if (!token.empty) deeper++; continue; }
      parent.kids.push(el);
      if (!token.empty) open.push(el);
    }
    if (++nodes >= most) { cut = true; break; }
  }
  return { root: top.kids.find((el) => el.name) ?? top, cut };
}

/** The first child of that name. */
export const kid = (el: El | undefined, name: string): El | undefined => el?.kids.find((one) => one.name === name);
export const kidsOf = (el: El | undefined, name: string): El[] => el?.kids.filter((one) => one.name === name) ?? [];

/** The element down a path of names. */
export function down(el: El | undefined, ...path: string[]): El | undefined {
  let at = el;
  for (const name of path) at = kid(at, name);
  return at;
}

/** The first element of that name anywhere below. */
export function find(el: El | undefined, name: string): El | undefined {
  for (const one of el?.kids ?? []) {
    if (one.name === name) return one;
    const found = find(one, name);
    if (found) return found;
  }
  return undefined;
}

export const get = (el: El | undefined, name: string): string | undefined => (el ? attr(el.attrs, name) : undefined);

/** A number attribute; undefined when it is not there or no number. A percentage ("40%", the strict form) counts in thousandths, as the others do. */
export function num(el: El | undefined, name: string): number | undefined {
  const value = get(el, name)?.trim();
  if (!value) return undefined;
  const number = value.endsWith('%') ? Number(value.slice(0, -1)) * 1_000 : Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/** A yes-or-no attribute as Office writes it. */
export function flag(el: El | undefined, name: string): boolean | undefined {
  const value = get(el, name);
  return value === undefined ? undefined : value === '1' || value === 'true' || value === 'on';
}

/** All words below, as they stand. */
export function wordsOf(el: El | undefined): string {
  if (!el) return '';
  if (!el.name) return el.text;
  let out = '';
  for (const one of el.kids) out += wordsOf(one);
  return out;
}

/** What a part points to, by its ids: another part, or an address in the web. */
export type Rels = Map<string, { type: string; target: string; web: boolean }>;

/** The pointers of `part`; unlike Zip.rels with the web addresses, for the links in a text. */
export async function relsOf(zip: Zip, part: string): Promise<Rels> {
  const cut = part.lastIndexOf('/');
  const folder = part.slice(0, Math.max(0, cut));
  const xml = await zip.text(`${folder ? `${folder}/` : ''}_rels/${part.slice(cut + 1)}.rels`);
  const out: Rels = new Map();
  if (!xml) return out;
  for (const token of xmlTokens(xml)) {
    if (token.kind !== 'open' || localName(token.name) !== 'Relationship') continue;
    const id = attr(token.attrs, 'Id');
    const target = attr(token.attrs, 'Target');
    if (!id || !target) continue;
    const web = attr(token.attrs, 'TargetMode') === 'External';
    out.set(id, { type: (attr(token.attrs, 'Type') ?? '').split('/').pop()!, target: web ? target : resolvePart(folder, target), web });
  }
  return out;
}

/** The target of the first pointer of that type. */
export function relOf(rels: Rels, type: string): string | undefined {
  for (const rel of rels.values()) if (rel.type === type && !rel.web) return rel.target;
  return undefined;
}

/** An address that may be a link on the page. */
export const safeLink = (address: string | undefined): string | undefined => (address && /^(https?:\/\/|mailto:|tel:)/i.test(address.trim()) ? address.trim() : undefined);
