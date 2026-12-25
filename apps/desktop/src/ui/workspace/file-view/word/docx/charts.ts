// A chart or a diagram inside a docx is a file of its own. The picture of it is not drawn here; its title, its numbers as a small
// table, and a diagram's words are, so that nothing it says is missing.
// Owns: those words and numbers. Never: draws a bar or an arrow.

import { addText, paragraph, type Block, type Cell, type Edges, type Look } from '../model.ts';
import { deep, elems, first, kid, rootOf, textIn, at, type Elem } from './xml-tree.ts';

const ROWS = 60;
const SERIES = 12;
const line = { width: 0.5, colour: '#bfbfbf', style: 'solid' } as const;
const EDGES: Edges = { top: line, right: line, bottom: line, left: line };

const words = (text: string, look: Look = {}): Block => { const one = paragraph(); addText(one.inlines, text, look); return one; };
const cell = (text: string, look: Look = {}): Cell => ({ blocks: [words(text, look)], across: 1, down: 1, edges: EDGES });

/** The values a chart keeps of its source, by their place. */
function values(of: Elem | undefined): Map<number, string> {
  const out = new Map<number, string>();
  for (const point of deep(of, 'c:pt')) {
    const index = Number(at(point, 'idx'));
    if (index >= 0 && index < 100_000 && !out.has(index)) out.set(index, textIn(kid(point, 'c:v')).trim());
  }
  return out;
}

/** 0.30000000000000004 → "0.3"; a word stays a word. */
const short = (raw: string): string => (/^-?\d+\.\d{5,}(?:e[-+]?\d+)?$/i.test(raw) ? String(Number(Number(raw).toPrecision(6))) : raw);

export function chartBlocks(xml: string | undefined): Block[] {
  const root = rootOf(xml);
  const chart = kid(root, 'c:chart');
  const out: Block[] = [];
  let title = '';
  for (const part of deep(kid(chart, 'c:title'), 'a:t')) title += textIn(part);
  if (title.trim()) out.push(words(title.trim(), { bold: true }));
  const all = [...deep(kid(chart, 'c:plotArea'), 'c:ser')];
  const series = all.slice(0, SERIES).map((one) => ({
    name: values(kid(one, 'c:tx')).get(0) ?? textIn(kid(kid(one, 'c:tx'), 'c:v')),
    labels: values(kid(one, 'c:cat') ?? kid(one, 'c:xVal')),
    numbers: values(kid(one, 'c:val') ?? kid(one, 'c:yVal')),
  }));
  if (!series.length) return out;
  const labels = series.find((one) => one.labels.size)?.labels ?? new Map<number, string>();
  const places = [...new Set(series.flatMap((one) => [...one.labels.keys(), ...one.numbers.keys()]))].sort((a, b) => a - b);
  const rows = places.slice(0, ROWS).map((place) => ({ cells: [cell(labels.get(place) ?? String(place + 1)), ...series.map((one) => cell(short(one.numbers.get(place) ?? '')))] }));
  if (rows.length) out.push({ kind: 'table', widths: [], rows: [{ header: true, cells: [cell(''), ...series.map((one) => cell(one.name, { bold: true }))] }, ...rows] });
  if (places.length > ROWS || all.length > SERIES) out.push(words('The chart has more numbers than are shown here.', { italic: true }));
  return out;
}

export function diagramBlocks(xml: string | undefined): Block[] {
  const out: Block[] = [];
  for (const point of elems(first(rootOf(xml), 'dgm:ptLst'), 'dgm:pt')) {
    for (const part of deep(point, 'a:p')) {
      let text = '';
      for (const piece of deep(part, 'a:t')) text += textIn(piece);
      if (text.trim() && out.length < 500) out.push(words(text.trim()));
    }
  }
  return out;
}
