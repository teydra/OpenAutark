// The styles of an OpenDocument presentation (24.12.2026). Nothing on a slide says its own look: it names a style, which names its
// parent, and so on up to the kind's usual one. The automatic styles of the slides and those of the master pages may carry the
// same names, so each has its own set over the common ones.
// Owns: finding what a style says, and the file's lengths and shares as numbers. Never: knows what a property does.

import { get, kid, kidsOf, num } from '../tree.ts';
import type { El } from '../tree.ts';

const FAR = 20_000; // points; a longer length is nonsense
const UNITS: Record<string, number> = { cm: 72 / 2.54, mm: 72 / 25.4, in: 72, inch: 72, pt: 1, pc: 12, px: 0.75 };

/** A length ("1.2cm") in points; undefined for anything else, a share too. */
export function points(value: string | undefined): number | undefined {
  const found = /^(-?(?:\d+(?:\.\d*)?|\.\d+))\s*(cm|mm|in|inch|pt|pc|px)$/.exec(value?.trim() ?? '');
  return found ? Math.max(-FAR, Math.min(FAR, Number(found[1]) * UNITS[found[2]!]!)) : undefined;
}

/** A share ("40%") as 0.4. */
export function share(value: string | undefined): number | undefined {
  const found = /^(-?(?:\d+(?:\.\d*)?|\.\d+))\s*%$/.exec(value?.trim() ?? '');
  return found ? Number(found[1]) / 100 : undefined;
}

type Kind = 'list-style' | 'gradient' | 'hatch' | 'fill-image' | 'marker' | 'stroke-dash' | 'page-layout' | 'table-template';
const KINDS = new Set<string>(['list-style', 'gradient', 'hatch', 'fill-image', 'marker', 'stroke-dash', 'page-layout', 'table-template'] satisfies Kind[]);
/** What such an element's own name is written as; it differs from kind to kind, and from version to version. */
const nameOf = (el: El): string | undefined => ['style:name', 'draw:name', 'table:name', 'text:style-name', 'table:style-name'].map((one) => get(el, one)).find((one) => one !== undefined);

/** A chain of styles, the nearest first. */
export type Chain = readonly El[];

export class Styles {
  readonly #styles = new Map<string, El>();
  readonly #named = new Map<string, El>();
  readonly #fonts = new Map<string, string>();

  /** `sets`: office:styles and the like; of two with the same name the earlier counts. */
  constructor(sets: readonly (El | undefined)[], fonts: readonly (El | undefined)[]) {
    for (const set of sets) {
      for (const el of set?.kids ?? []) {
        const [into, key] = el.name === 'style' ? [this.#styles, `${get(el, 'style:family')} ${get(el, 'style:name')}`]
          : el.name === 'default-style' ? [this.#styles, `${get(el, 'style:family')} `]
            : KINDS.has(el.name) ? [this.#named, `${el.name} ${nameOf(el)}`] : [undefined, ''];
        if (into && !into.has(key)) into.set(key, el);
      }
    }
    for (const list of fonts) {
      for (const face of kidsOf(list, 'font-face')) {
        const name = get(face, 'style:name');
        if (name && !this.#fonts.has(name)) this.#fonts.set(name, get(face, 'svg:font-family') ?? name);
      }
    }
  }

  /** The style and its parents. */
  chain(family: string, name: string | undefined): El[] {
    const out: El[] = [];
    let next = name;
    while (next && out.length < 20) {
      const el = this.#styles.get(`${family} ${next}`);
      if (!el || out.includes(el)) break;
      out.push(el);
      next = get(el, 'style:parent-style-name');
    }
    return out;
  }

  /** What a kind looks like where no style says anything. */
  usual(family: string): El[] {
    const el = this.#styles.get(`${family} `);
    return el ? [el] : [];
  }

  named(kind: Kind, name: string | undefined): El | undefined { return name ? this.#named.get(`${kind} ${name}`) : undefined; }

  /** The family behind a font's name in this file, without its quotes. */
  font(name: string | undefined): string | undefined {
    return name && (this.#fonts.get(name) ?? name);
  }
}

/** The first of a list of families, without quotes. */
export const family = (list: string | undefined): string | undefined => list?.split(',')[0]!.trim().replace(/^["']|["']$/g, '');

/** What the nearest style of a chain says about `name` in its `holder` ("text-properties"). */
export function said(chain: Chain, holder: string, name: string): string | undefined {
  for (const style of chain) {
    for (const el of style.kids) {
      if (el.name !== holder) continue;
      const value = get(el, name);
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

/** The element of that name the nearest style holds inside its `holder`. */
export function inside(chain: Chain, holder: string, name: string): El | undefined {
  for (const style of chain) {
    const el = kid(kid(style, holder), name);
    if (el) return el;
  }
  return undefined;
}

/** A chain as a paragraph at a deeper level of an outline sees it: "Title-outline1" stands for the first level, 2 to 9 for the others. */
export function atLevel(styles: Styles, chain: Chain, level: number): Chain {
  if (level < 2) return chain;
  const at = chain.findIndex((style) => /outline1$/.test(get(style, 'style:name') ?? ''));
  if (at < 0) return chain;
  const deeper = styles.chain('presentation', get(chain[at], 'style:name')!.replace(/1$/, String(Math.min(9, level))));
  return deeper.length ? [...chain.slice(0, at), ...deeper] : chain;
}

/** The properties of one level of a list style. */
export const levelOf = (list: El | undefined, level: number): El | undefined => list?.kids.find((one) => one.name.startsWith('list-level-style-') && num(one, 'text:level') === level);
