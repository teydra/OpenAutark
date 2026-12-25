// An OpenDocument names a style in a family (a paragraph, a piece of text, a cell …). Automatic styles in the text often
// inherit the real choices from a named style in styles.xml. A list has a separate style for each depth.
// Owns: these choices and the counters that continue from one list to another. Never: reads a paragraph or builds a table.

import { at, elems, kid, points, type Elem } from './docx/xml-tree.ts';
import { hexColour, type Cell, type Edges, type Line, type Look, type Paragraph } from './model.ts';
import { formatNumber, type NumberStyle } from './numbers.ts';
import { plainLetters } from './symbols.ts';

interface Style {
  look: Look;
  para: Partial<Paragraph>;
  cell: Partial<Cell>;
  width?: number;
  page?: boolean;
  hidden?: boolean;
}

const blank = (): Style => ({ look: {}, para: {}, cell: {} });

function border(raw: string): Line | undefined {
  const [size, kind, ink] = raw.trim().split(/\s+/, 3);
  if (!kind || kind === 'none') return undefined;
  const style = kind === 'dashed' || kind === 'double' || kind === 'dotted' ? kind : 'solid';
  return { width: points(size) ?? 0.5, colour: hexColour(ink) ?? '#000000', style };
}

function borders(node: Elem, inherited?: Edges): Edges | undefined {
  let edges = inherited;
  const all = at(node, 'fo:border');
  for (const side of ['left', 'top', 'right', 'bottom'] as const) {
    const raw = at(node, 'fo:border-' + side) ?? all;
    if (raw !== undefined) edges = { ...edges, [side]: border(raw) };
  }
  return edges;
}

function apply(style: Style, props: Elem, fonts: Map<string, string>): void {
  const { look, para, cell } = style;
  const get = (name: string) => at(props, name);
  const ground = get('fo:background-color');
  if (props.name === 'style:text-properties') {
    const weight = get('fo:font-weight');
    if (weight) look.bold = weight === 'bold' || Number(weight) >= 600;
    if (get('fo:font-style')) look.italic = get('fo:font-style') !== 'normal';
    if (get('style:text-underline-style')) look.underline = get('style:text-underline-style') !== 'none';
    if (get('style:text-line-through-style')) look.strike = get('style:text-line-through-style') !== 'none';
    const pos = get('style:text-position');
    if (pos) look.raise = pos.startsWith('super') || parseFloat(pos) > 0 ? 'super' : pos.startsWith('sub') || parseFloat(pos) < 0 ? 'sub' : undefined;
    if (get('fo:color')) look.colour = hexColour(get('fo:color'));
    if (ground) look.ground = hexColour(ground);
    const font = get('style:font-name') ?? get('fo:font-family');
    if (font) look.font = (fonts.get(font) ?? font).slice(0, 100).replace(/['"]/g, '');
    const size = get('fo:font-size');
    if (size) look.size = /^\d{1,3}%$/.test(size) ? (look.size ?? 12) * parseFloat(size) / 100 : points(size);
    if (get('fo:text-transform') === 'uppercase') look.caps = 'all';
    if (get('fo:font-variant') === 'small-caps') look.caps = 'small';
    if (get('text:display')) style.hidden = get('text:display') === 'none';
  }
  if (props.name === 'style:paragraph-properties') {
    if (ground) para.ground = hexColour(ground);
    const align = get('fo:text-align');
    if (align) para.align = align === 'center' || align === 'justify' ? align : align === 'end' || align === 'right' ? 'end' : 'start';
    if (get('style:writing-mode')) para.rtl = get('style:writing-mode')?.startsWith('rl');
    if (get('fo:break-before')) style.page = get('fo:break-before') === 'page';
    para.indent = points(get('fo:margin-left')) ?? para.indent;
    para.indentEnd = points(get('fo:margin-right')) ?? para.indentEnd;
    para.before = points(get('fo:margin-top')) ?? para.before;
    para.after = points(get('fo:margin-bottom')) ?? para.after;
    para.first = points(get('fo:text-indent')) ?? para.first;
    const height = get('fo:line-height');
    if (height && /^\d{1,3}%$/.test(height)) para.lines = parseFloat(height) / 100;
    para.edges = borders(props, para.edges);
  }
  if (props.name === 'style:table-cell-properties') {
    if (ground) cell.ground = hexColour(ground);
    cell.edges = borders(props, cell.edges);
    const stand = get('style:vertical-align');
    if (stand === 'middle' || stand === 'bottom') cell.stand = stand;
  }
  if (props.name === 'style:table-column-properties') style.width = points(get('style:column-width'));
}

export class Styles {
  private readonly fonts = new Map<string, string>();
  private readonly definitions = new Map<string, Elem>();
  private readonly resolved = new Map<string, Style>();
  readonly lists = new Map<string, Map<number, Elem>>();

  add(node: Elem): void {
    const name = at(node, 'style:name') ?? '';
    if (node.name === 'style:font-face') this.fonts.set(name, at(node, 'svg:font-family') ?? name);
    if (node.name === 'style:style' || node.name === 'style:default-style') this.definitions.set(at(node, 'style:family') + ':' + name, node);
    if (node.name === 'text:list-style') {
      const levels = new Map<number, Elem>();
      for (const level of elems(node)) levels.set(Number(at(level, 'text:level')), level);
      this.lists.set(name, levels);
    }
  }

  get(family: string, name = '', depth = 0): Style {
    const key = family + ':' + name;
    const known = this.resolved.get(key);
    if (known) return known;
    if (depth >= 32) return blank();
    const node = this.definitions.get(key);
    const parent = name ? this.get(family, at(node, 'style:parent-style-name'), depth + 1) : blank();
    if (!node) return parent;
    const style = { ...parent, look: { ...parent.look }, para: { ...parent.para }, cell: { ...parent.cell } };
    for (const props of elems(node)) apply(style, props, this.fonts);
    this.resolved.set(key, style);
    return style;
  }
}

function numberStyle(fmt: string | undefined): NumberStyle {
  switch (fmt) {
    case 'i': return 'roman';
    case 'I': return 'ROMAN';
    case 'a': return 'letter';
    case 'A': return 'LETTER';
    case '': return 'none';
    default: return 'decimal';
  }
}

export interface ListContext { style: string; numbers: string[] }

export class Lists {
  private readonly counts = new Map<string, number>();
  private readonly styles: Styles;
  constructor(styles: Styles) { this.styles = styles; }

  begin(node: Elem, outer?: ListContext) {
    const style = at(node, 'text:style-name') ?? outer?.style ?? '';
    const above = outer?.numbers ?? [];
    const level = above.length + 1;
    const rule = this.styles.lists.get(style)?.get(level);
    const key = level + ':' + style;
    const id = at(node, 'xml:id');
    const from = at(node, 'text:continue-list');
    const next = from ? this.counts.get('#' + from) : at(node, 'text:continue-numbering') === 'true' ? this.counts.get(key) : undefined;
    let count = next ?? (Number(at(rule, 'text:start-value')) || 1);
    const look = this.styles.get('text', at(rule, 'text:style-name')).look;
    const prefix = at(rule, 'style:num-prefix')?.slice(0, 64) ?? '';
    const suffix = at(rule, 'style:num-suffix')?.slice(0, 64) ?? '';
    const format = numberStyle(at(rule, 'style:num-format'));
    const show = Math.min(10, Math.max(1, Number(at(rule, 'text:display-levels')) || 1));
    const font = at(kid(rule, 'style:text-properties'), 'style:font-name');
    const bullet = plainLetters(at(rule, 'text:bullet-char')?.slice(0, 8) ?? '•', font?.slice(0, 100));
    return (item: Elem) => {
      const start = at(item, 'text:start-value');
      if (start && /^\d{1,9}$/.test(start)) count = Number(start);
      const numbers = [...above, formatNumber(count++, format)];
      this.counts.set(key, count);
      if (id) this.counts.set('#' + id, count);
      const text = rule?.name === 'text:list-level-style-number' ? prefix + numbers.slice(-show).join('.') + suffix : bullet;
      return { context: { style, numbers }, mark: { text, look } };
    };
  }
}
