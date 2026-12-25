// The styles of a docx: most of a document's look stands here and not in its text. A style builds on another one (basedOn), all of
// them on the document's defaults; a table style adds looks for its first row, its bands, its corners.
// Owns: styles.xml, following basedOn, and the order in which looks are laid over each other. Never: reads the text.

import { allEdges, lay, paraProps, runProps, shading, SWITCHES, type AllEdges, type ParaProps, type RunProps } from './props.ts';
import type { Theme } from './theme.ts';
import { at, elems, isOn, kid, val, type Elem } from './xml-tree.ts';

export interface ParaStyle { run: RunProps; para: ParaProps; level?: number }
export interface TableLayer { run: RunProps; para: ParaProps; ground?: string; edges: AllEdges }
export interface TableStyle { whole: TableLayer; parts: Map<string, TableLayer>; rowBand: number; columnBand: number }

export interface Styles {
  /** The document's defaults, under everything. */
  base: { run: RunProps; para: ParaProps };
  paragraph(id: string | undefined): ParaStyle;
  character(id: string | undefined): RunProps;
  table(id: string | undefined): TableStyle;
}

/** The looks a table style can hold beside its own (tables.ts, `layersFor`). */
const PARTS = new Set(['band1Vert', 'band2Vert', 'band1Horz', 'band2Horz', 'firstCol', 'lastCol', 'firstRow', 'lastRow', 'nwCell', 'neCell', 'swCell', 'seCell']);

const emptyLayer = (): TableLayer => ({ run: {}, para: {}, edges: {} });

function layer(of: Elem, theme: Theme): TableLayer {
  const cell = kid(of, 'w:tcPr');
  const table = kid(of, 'w:tblPr');
  return {
    run: runProps(kid(of, 'w:rPr'), theme),
    para: paraProps(kid(of, 'w:pPr'), theme),
    ground: shading(kid(cell, 'w:shd') ?? kid(table, 'w:shd'), theme),
    edges: lay(allEdges(kid(table, 'w:tblBorders'), theme), allEdges(kid(cell, 'w:tcBorders'), theme)),
  };
}

export const layLayer = (under: TableLayer, over: TableLayer | undefined): TableLayer =>
  (over ? { run: lay(under.run, over.run), para: lay(under.para, over.para), ground: over.ground ?? under.ground, edges: lay(under.edges, over.edges) } : under);

export function readStyles(root: Elem, theme: Theme): Styles {
  const defaults = kid(root, 'w:docDefaults');
  const all = new Map<string, Elem>();
  const usual = new Map<string, string>(); // kind → the style of text that names none
  for (const style of elems(root, 'w:style')) {
    const id = at(style, 'w:styleId');
    if (!id) continue;
    all.set(id, style);
    const kind = at(style, 'w:type') ?? 'paragraph';
    const standard = at(style, 'w:default');
    if (standard !== undefined && isOn(standard)) usual.set(kind, id);
  }

  /** What a style comes to: what it builds on, then its own on top. Each style is worked out once and kept, not once for every name
   *  that leads to it; names nobody defined share the usual style. A circle ends where it closes. */
  const finished = <T>(kind: string, ground: T, over: (under: T, style: Elem) => T): ((id: string | undefined) => T) => {
    const known = new Map<string, T>();
    return (id) => {
      const open = new Map<string, Elem>();
      let next = id !== undefined && all.has(id) ? id : usual.get(kind);
      while (next !== undefined && !known.has(next) && !open.has(next)) {
        const style = all.get(next);
        if (!style) break;
        open.set(next, style);
        next = val(style, 'w:basedOn');
      }
      let so = (next === undefined ? undefined : known.get(next)) ?? ground;
      for (const [name, style] of [...open].reverse()) { so = over(so, style); known.set(name, so); }
      return so;
    };
  };

  const headingOf = (style: Elem): number | undefined => {
    const name = val(style, 'w:name') ?? '';
    return /^title$/i.test(name) ? 1 : Number(/^heading ([1-9])$/i.exec(name)?.[1] ?? 0) || undefined;
  };

  const paragraph = finished<ParaStyle & { heading?: number }>('paragraph', { run: {}, para: {} }, (under, style) => {
    const own = paraProps(kid(style, 'w:pPr'), theme);
    // a list's own indents go before those of the styles below it
    const para = lay(own.list === undefined ? under.para : { ...under.para, start: undefined, first: undefined }, own);
    const heading = headingOf(style) ?? under.heading;
    return { run: lay(under.run, runProps(kid(style, 'w:rPr'), theme)), para, heading, level: heading ?? (para.outline !== undefined && para.outline < 9 ? para.outline + 1 : undefined) };
  });

  const character = finished<RunProps>('character', {}, (under, style) => lay(under, runProps(kid(style, 'w:rPr'), theme)));

  const table = finished<TableStyle>('table', { whole: emptyLayer(), parts: new Map(), rowBand: 1, columnBand: 1 }, (under, style) => {
    const size = (name: string) => { const n = Number(val(kid(style, 'w:tblPr'), name) ?? NaN); return n >= 1 && n <= 100 ? n : undefined; };
    const parts = new Map(under.parts);
    for (const part of elems(style, 'w:tblStylePr')) {
      const kind = at(part, 'w:type') ?? '';
      if (PARTS.has(kind)) parts.set(kind, layLayer(parts.get(kind) ?? emptyLayer(), layer(part, theme)));
    }
    return { whole: layLayer(under.whole, layer(style, theme)), parts, rowBand: size('w:tblStyleRowBandSize') ?? under.rowBand, columnBand: size('w:tblStyleColBandSize') ?? under.columnBand };
  });

  return {
    base: { run: runProps(kid(kid(defaults, 'w:rPrDefault'), 'w:rPr'), theme), para: paraProps(kid(kid(defaults, 'w:pPrDefault'), 'w:pPr'), theme) },
    paragraph,
    character: (id) => (id === undefined || !all.has(id) ? {} : character(id)),
    table,
  };
}

/** The run's finished properties: defaults, table, paragraph style, character style, then what the run says itself. */
export function stack(base: RunProps, table: RunProps, para: RunProps, character: RunProps, own: RunProps): RunProps {
  const out = lay(lay(lay(lay(base, table), para), character), own);
  for (const name of SWITCHES) {
    if (own[name] !== undefined) continue;
    const said = [table[name], para[name], character[name]];
    if (said.some((one) => one !== undefined)) out[name] = said.filter(Boolean).length % 2 === 1;
  }
  return out;
}
