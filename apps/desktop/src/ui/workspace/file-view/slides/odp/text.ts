// The words of an OpenDocument shape with everything their styles say (24.12.2026). A letter asks its span's style, then its
// paragraph's, then the shape's own, whose parents are the master's; in an outline each level has a master style of its own.
// Bullets and numbers stand in list styles, apart from the text.
// Owns: paragraphs, runs, bullets and numbers, and the text's room in its shape. Never: finds shapes (shapes.ts), draws.

import { colorOf } from '../colors.ts';
import { fontList, isSymbolFont, plainSigns } from '../fonts.ts';
import type { Bullet, Paragraph, Room, Run, TextBody } from '../model.ts';
import { numberSign } from '../numbers.ts';
import { get, kid, num, safeLink, wordsOf } from '../tree.ts';
import type { El } from '../tree.ts';
import { atLevel, family, inside, levelOf, points, said, share } from './styles.ts';
import type { Chain, Styles } from './styles.ts';

export interface TextSource {
  styles: Styles;
  /** The shape's styles, the nearest first, the usual one last. */
  chain: Chain;
  /** What stands for "black, or white on something dark". */
  auto: string;
  number: number;
  /** What the footer, the header and the date on this slide say. */
  fields: { footer: string; header: string; date: string };
  room: Room;
}

const LETTERS = 'text-properties';
const LINES = 'paragraph-properties';

function sizeOf(chain: Chain): number {
  let times = 1;
  for (const style of chain) {
    const value = get(kid(style, LETTERS), 'fo:font-size');
    const size = points(value);
    if (size) return Math.max(1, Math.min(4_000, size * times));
    times *= share(value) || 1;
  }
  return Math.max(1, 18 * times);
}

function fontOf(chain: Chain, styles: Styles): string | undefined {
  for (const style of chain) {
    const el = kid(style, LETTERS);
    const name = get(el, 'fo:font-family') ?? styles.font(get(el, 'style:font-name'));
    if (name) return family(name);
  }
  return undefined;
}

function colorIn(chain: Chain, auto: string): string {
  for (const style of chain) {
    const el = kid(style, LETTERS);
    if (get(el, 'style:use-window-font-color') === 'true') return auto;
    const color = colorOf(get(el, 'fo:color'));
    if (color) return color;
  }
  return auto;
}

type Look = Omit<Run, 'text'> & { symbols: string | undefined };

/** What letters look like whose styles are `chain`. */
function lookOf(chain: Chain, from: TextSource): Look {
  const of = (name: string): string | undefined => said(chain, LETTERS, name);
  const line = (value: string | undefined): boolean => value !== undefined && value !== 'none';
  const name = fontOf(chain, from.styles);
  const look: Look = { size: sizeOf(chain), font: fontList(name), color: colorIn(chain, from.auto), alpha: 1, symbols: isSymbolFont(name) ? name : undefined };
  const weight = of('fo:font-weight');
  if (weight === 'bold' || Number(weight) >= 600) look.bold = true;
  if (/^(italic|oblique)$/.test(of('fo:font-style') ?? '')) look.italic = true;
  if (line(of('style:text-underline-style'))) look.underline = true;
  if (line(of('style:text-line-through-style')) || line(of('style:text-line-through-type'))) look.strike = true;
  if (of('fo:text-transform') === 'uppercase') look.caps = 'all';
  else if (of('fo:font-variant') === 'small-caps') look.caps = 'small';
  const raise = (of('style:text-position') ?? '').trim().split(/\s+/)[0];
  const up = raise === 'super' ? 0.33 : raise === 'sub' ? -0.33 : share(raise) ?? 0;
  if (up) look.raise = Math.max(-1, Math.min(1, up));
  const spacing = points(of('fo:letter-spacing'));
  if (spacing) look.spacing = Math.max(-50, Math.min(200, spacing));
  const mark = colorOf(of('fo:background-color'));
  if (mark) look.mark = { color: mark, alpha: 1 };
  return look;
}

/** The runs of one paragraph; blanks in a row count as one, as the format has it, and real ones are written as text:s. */
class Runs {
  readonly out: Run[] = [];
  readonly #from: TextSource;
  readonly #looks = new Map<string, Look>();
  readonly #base: Chain;
  #blank = true;

  constructor(from: TextSource, base: Chain) { this.#from = from; this.#base = base; }

  #look(spans: readonly string[]): Look {
    const key = spans.join('\n');
    let look = this.#looks.get(key);
    if (!look) this.#looks.set(key, look = lookOf([...spans.flatMap((name) => this.#from.styles.chain('text', name)), ...this.#base], this.#from));
    return look;
  }

  add(text: string, spans: readonly string[], link: string | undefined, exact = false): void {
    let words = exact ? text : text.replace(/[ \t\r\n]+/g, ' ');
    if (!exact && this.#blank && words.startsWith(' ')) words = words.slice(1);
    const { room } = this.#from;
    const taken = words.slice(0, Math.max(0, room.letters));
    if (taken.length < words.length) room.left = true;
    room.letters -= taken.length;
    if (!taken) return;
    this.#blank = !exact && taken.endsWith(' ');
    const { symbols, ...look } = this.#look(spans);
    const run: Run = { text: plainSigns(taken, symbols), ...look };
    if (link) { run.link = link; run.underline = true; }
    this.out.push(run);
  }

  walk(el: El, spans: readonly string[], link: string | undefined, depth: number): void {
    const { fields, number } = this.#from;
    for (const one of el.kids) {
      if (!one.name) this.add(one.text, spans, link);
      else if (one.name === 's') this.add(' '.repeat(Math.max(1, Math.min(200, num(one, 'text:c') ?? 1))), spans, link, true);
      else if (one.name === 'tab') this.add('\t', spans, link, true);
      else if (one.name === 'line-break') this.add('\n', spans, link, true);
      else if (one.name === 'page-number') this.add(String(number), spans, link, true);
      else if (one.name === 'footer') this.add(fields.footer, spans, link);
      else if (one.name === 'header') this.add(fields.header, spans, link);
      else if (one.name === 'date-time') this.add(fields.date, spans, link);
      else if (one.name === 'annotation' || one.name === 'note' || one.name === 'ruby-text' || one.name === 'title' || one.name === 'desc') continue;
      else if (depth < 30) {
        const name = one.name === 'span' ? get(one, 'text:style-name') : undefined;
        this.walk(one, name ? [name, ...spans] : spans, one.name === 'a' ? safeLink(get(one, 'xlink:href')) ?? link : link, depth + 1);
      }
    }
  }
}

const FORMS: Record<string, string> = { 1: 'arabicPlain', a: 'alphaLcPlain', A: 'alphaUcPlain', i: 'romanLcPlain', I: 'romanUcPlain' };

/** A paragraph's place in its list: `value` is null where it goes on without a sign of its own. */
interface Place { level: number; list: El | undefined; value: number | null }

function bulletOf(place: Place, first: Run, from: TextSource): Bullet | undefined {
  const rule = levelOf(place.list, place.level);
  if (!rule || place.value === null) return undefined;
  const chain = [rule];
  const look = lookOf(chain, from);
  const own = kid(rule, LETTERS);
  const form = get(rule, 'style:num-format');
  const numbered = rule.name === 'list-level-style-number';
  const name = fontOf(chain, from.styles);
  const sign = numbered ? `${get(rule, 'style:num-prefix') ?? ''}${form && FORMS[form] ? numberSign(FORMS[form], place.value) : ''}${get(rule, 'style:num-suffix') ?? ''}`
    : rule.name === 'list-level-style-image' ? '•' : plainSigns(get(rule, 'text:bullet-char') ?? '•', look.symbols, '•').replace(/[\ue000-\uf8ff]/g, '•');
  if (!sign.trim()) return undefined;
  const size = get(own, 'fo:font-size');
  const color = colorOf(get(own, 'fo:color'));
  return {
    text: sign, color: color ?? first.color, alpha: color ? 1 : first.alpha,
    size: Math.max(1, Math.min(1_000, points(size) ?? first.size * (share(size) ?? 1))),
    font: numbered || !name || look.symbols || /symbol/i.test(name) ? first.font : fontList(name),
  };
}

/** Where a list level puts its text, and how far its sign stands out to the left. */
function listRoom(place: Place): { margin: number; indent: number } {
  const rule = kid(levelOf(place.list, place.level), 'list-level-properties');
  if (!rule) return { margin: 0, indent: 0 };
  const label = kid(rule, 'list-level-label-alignment');
  if (label) return { margin: points(get(label, 'fo:margin-left')) ?? 0, indent: points(get(label, 'fo:text-indent')) ?? 0 };
  const width = points(get(rule, 'text:min-label-width')) ?? 0;
  return { margin: (points(get(rule, 'text:space-before')) ?? 0) + width, indent: -width };
}

const within = (value: number, most: number): number => Math.max(-most, Math.min(most, value));

function paragraphOf(p: El, place: Place | null, from: TextSource): Paragraph {
  const own = from.styles.chain('paragraph', get(p, 'text:style-name'));
  const chain = [...own, ...(place ? atLevel(from.styles, from.chain, place.level) : from.chain)];
  const of = (name: string): string | undefined => said(chain, LINES, name);
  const runs = new Runs(from, chain);
  runs.walk(p, [], undefined, 0);
  const size = runs.out.length ? Math.max(...runs.out.map((run) => run.size)) : sizeOf(chain);
  const rtl = /^rl/.test(of('style:writing-mode') ?? '');
  const align = of('fo:text-align');
  const list = place ? listRoom(place) : { margin: 0, indent: 0 };
  const height = of('fo:line-height');
  const lines = points(height);
  const out: Paragraph = {
    runs: runs.out, size, rtl,
    align: align === 'center' || align === 'justify' ? align : align === 'right' || align === (rtl ? 'start' : 'end') || (rtl && align === undefined) ? 'right' : 'left',
    // A paragraph's own room and its list's add up.
    margin: Math.max(0, within((points(of('fo:margin-left')) ?? 0) + list.margin, 2_000)), indent: within((points(of('fo:text-indent')) ?? 0) + list.indent, 2_000),
    before: Math.max(0, within(points(of('fo:margin-top')) ?? 0, 1_500)), after: Math.max(0, within(points(of('fo:margin-bottom')) ?? 0, 1_500)),
    line: lines ? { points: Math.max(1, lines) } : { share: Math.max(0.2, Math.min(10, share(height) ?? 1)) },
  };
  const bullet = place && out.runs.some((run) => run.text.trim()) ? bulletOf(place, out.runs[0]!, from) : undefined;
  if (bullet) out.bullet = bullet;
  return out;
}

/** The text in a shape, a text box or a cell; undefined when it holds no word. */
export function textOf(body: El | undefined, from: TextSource, kind: 'frame' | 'shape' = 'frame'): TextBody | undefined {
  if (!body) return undefined;
  const paragraphs: Paragraph[] = [];
  /** How far each list style has counted at each level, for a list that goes on. */
  const counted = new Map<string, number>();
  const add = (p: El, place: Place | null): void => {
    if (from.room.letters <= 0) { from.room.left = true; return; }
    from.room.letters--;
    paragraphs.push(paragraphOf(p, place, from));
  };
  const walk = (el: El, level: number, list: El | undefined, name: string): void => {
    for (const one of el.kids) {
      if (one.name === 'p' || one.name === 'h') add(one, level ? { level, list, value: null } : null);
      else if (one.name === 'list') items(one, level + 1, list, name);
      else if (one.name === 'section' || one.name === 'text-box') walk(one, level, list, name);
    }
  };
  const items = (el: El, level: number, outer: El | undefined, outerName: string): void => {
    if (level > 10) { from.room.left = true; return; }
    const own = get(el, 'text:style-name');
    const name = own ?? outerName;
    const list = from.styles.named('list-style', own) ?? outer ?? inside(from.chain, 'graphic-properties', 'list-style');
    const start = num(levelOf(list, level), 'text:start-value') ?? 1;
    const key = `${level} ${name}`;
    let value = get(el, 'text:continue-numbering') === 'true' ? counted.get(key) ?? start - 1 : start - 1;
    for (const item of el.kids) {
      if (item.name !== 'list-item' && item.name !== 'list-header') continue;
      // Only the first paragraph of an item has its sign; an item that merely holds a deeper list has none.
      const [first, ...rest] = item.kids.filter((one) => one.name);
      if (first && (first.name === 'p' || first.name === 'h')) {
        if (item.name === 'list-item') value = num(item, 'text:start-value') ?? value + 1;
        add(first, { level, list, value: item.name === 'list-item' ? value : null });
        walk({ ...item, kids: rest }, level, list, name);
      } else walk(item, level, list, name);
    }
    counted.set(key, value);
  };
  walk(body, 0, undefined, '');
  if (!paragraphs.some((one) => one.runs.some((run) => run.text.trim()))) return undefined;

  const of = (name: string): string | undefined => said(from.chain, 'graphic-properties', name);
  const pad = (side: string, usual: number): number => Math.max(-200, Math.min(500, points(of(`fo:padding-${side}`)) ?? points(of('fo:padding')) ?? usual));
  const anchor = of('draw:textarea-vertical-align');
  const grows = of('draw:auto-grow-width') === 'true';
  const wrap = kind === 'shape' ? of('fo:wrap-option') !== 'no-wrap' : !grows;
  const columns = num(inside(from.chain, 'graphic-properties', 'columns'), 'fo:column-count');
  return {
    paragraphs, pad: [pad('left', 7.09), pad('top', 3.54), pad('right', 7.09), pad('bottom', 3.54)],
    anchor: anchor === 'middle' ? 'middle' : anchor === 'bottom' ? 'bottom' : 'top',
    centered: !wrap && of('draw:textarea-horizontal-align') === 'center',
    wrap, scale: 1, fits: of('draw:fit-to-size') === 'shrink-to-fit' || of('style:shrink-to-fit') === 'true',
    turn: said(from.chain, LINES, 'style:writing-mode') === 'tb-rl' ? 90 : 0,
    columns: Math.max(1, Math.min(16, Math.round(columns ?? 1))),
  };
}

/** The lines of a text as plain words, without a line that says nothing at the start or end. */
export function linesOf(el: El | undefined): string[] {
  const out: string[] = [];
  const walk = (at: El): void => {
    for (const one of at.kids) {
      if (one.name === 'p' || one.name === 'h') out.push(...plain(one).split('\n'));
      else if (one.name && one.name !== 'annotation') walk(one);
    }
  };
  const plain = (at: El): string => {
    let line = '';
    for (const one of at.kids) {
      line += !one.name ? one.text.replace(/[ \t\r\n]+/g, ' ') : one.name === 's' ? ' '.repeat(Math.max(1, Math.min(200, num(one, 'text:c') ?? 1)))
        : one.name === 'tab' ? '\t' : one.name === 'line-break' ? '\n' : one.name === 'span' || one.name === 'a' ? plain(one) : one.name === 'annotation' ? '' : wordsOf(one);
    }
    return line;
  };
  if (el) walk(el);
  while (out.length && !out[0]!.trim()) out.shift();
  while (out.length && !out[out.length - 1]!.trim()) out.pop();
  return out;
}
