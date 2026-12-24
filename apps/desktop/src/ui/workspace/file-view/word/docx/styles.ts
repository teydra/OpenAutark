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

  /** The style and what it builds on, the ground first. A circle ends where it closes. */
  const chain = (id: string | undefined, kind: string): Elem[] => {
    const out: Elem[] = [];
    let next = id !== undefined && all.has(id) ? id : usual.get(kind);
    while (next !== undefined && out.length < 40) {
      const style = all.get(next);
      if (!style || out.includes(style)) break;
      out.unshift(style);
      next = val(style, 'w:basedOn');
    }
    return out;
  };

  const levelOf = (styles: Elem[], outline: number | undefined): number | undefined => {
    for (let index = styles.length - 1; index >= 0; index--) {
      const name = val(styles[index], 'w:name') ?? '';
      const heading = /^heading ([1-9])$/i.exec(name)?.[1];
      if (heading) return Number(heading);
      if (/^title$/i.test(name)) return 1;
    }
    return outline !== undefined && outline < 9 ? outline + 1 : undefined;
  };

  const paragraphs = new Map<string, ParaStyle>();
  const tables = new Map<string, TableStyle>();
  const characters = new Map<string, RunProps>();

  return {
    base: { run: runProps(kid(kid(defaults, 'w:rPrDefault'), 'w:rPr'), theme), para: paraProps(kid(kid(defaults, 'w:pPrDefault'), 'w:pPr'), theme) },
    paragraph(id) {
      const key = id ?? '';
      let known = paragraphs.get(key);
      if (!known) {
        const styles = chain(id, 'paragraph');
        let run: RunProps = {};
        let para: ParaProps = {};
        for (const style of styles) {
          run = lay(run, runProps(kid(style, 'w:rPr'), theme));
          const own = paraProps(kid(style, 'w:pPr'), theme);
          if (own.list !== undefined) para = { ...para, start: undefined, first: undefined }; // a list's own indents go before those of the styles below it
          para = lay(para, own);
        }
        known = { run, para, level: levelOf(styles, para.outline) };
        paragraphs.set(key, known);
      }
      return known;
    },
    character(id) {
      if (id === undefined || !all.has(id)) return {};
      let known = characters.get(id);
      if (!known) {
        known = chain(id, 'character').reduce<RunProps>((run, style) => lay(run, runProps(kid(style, 'w:rPr'), theme)), {});
        characters.set(id, known);
      }
      return known;
    },
    table(id) {
      const key = id ?? '';
      let known = tables.get(key);
      if (!known) {
        known = { whole: emptyLayer(), parts: new Map(), rowBand: 1, columnBand: 1 };
        for (const style of chain(id, 'table')) {
          known.whole = layLayer(known.whole, layer(style, theme));
          const size = (name: string) => { const n = Number(val(kid(style, 'w:tblPr'), name) ?? NaN); return n >= 1 && n <= 100 ? n : undefined; };
          known.rowBand = size('w:tblStyleRowBandSize') ?? known.rowBand;
          known.columnBand = size('w:tblStyleColBandSize') ?? known.columnBand;
          for (const part of elems(style, 'w:tblStylePr')) {
            const kind = at(part, 'w:type') ?? '';
            known.parts.set(kind, layLayer(known.parts.get(kind) ?? emptyLayer(), layer(part, theme)));
          }
        }
        tables.set(key, known);
      }
      return known;
    },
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
