// A chart's numbers as the file keeps them beside the drawing (24.12.2026): the chart itself is a table elsewhere, but its last
// labels and values stand here. Columns, bars, lines, areas, pies and rings are drawn from them; what has two kinds at once, or
// a form nobody here draws, becomes its numbers in a table, since a wrong picture of numbers is worse than none.
// Owns: c:chartSpace to a Chart. Never: draws (ChartDrawing.tsx), or opens the workbook behind it.

import type { Chart } from '../model.ts';
import { down, find, get, kid, kidsOf, num, wordsOf } from '../tree.ts';
import type { El, Rels } from '../tree.ts';
import { fillOf, themeColor } from './look.ts';
import type { Look } from './look.ts';

const SERIES = 40;
const POINTS = 1_000;

const FORMS: Record<string, Chart['form']> = {
  barChart: 'column', bar3DChart: 'column', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'ring',
};

/** A day as the file counts it, readable. */
const dayOf = (serial: number): string => { const day = new Date(Math.round((serial - 25_569) * 86_400_000)); return Number.isNaN(day.getTime()) ? String(serial) : day.toISOString().slice(0, 10); };

/** The kept values below c:cat, c:val and their like, each at its place. */
function kept(holder: El | undefined, most: number): (string | undefined)[] {
  const ref = holder?.kids[0];
  const cache = /Cache$|Lit$/.test(ref?.name ?? '') ? ref : ref?.kids.find((one) => /Cache$/.test(one.name));
  if (!cache) return [];
  const format = wordsOf(kid(cache, 'formatCode'));
  const dates = /[dy]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]/g, '')) && /Cache$|Lit$/.test(cache.name) && cache.name.startsWith('num');
  const out: (string | undefined)[] = [];
  // Labels in several levels: the innermost stands first.
  for (const pt of kidsOf(cache.name === 'multiLvlStrCache' ? kid(cache, 'lvl') : cache, 'pt')) {
    const at = num(pt, 'idx') ?? 0;
    if (at < 0 || at >= most) continue;
    const text = wordsOf(kid(pt, 'v'));
    out[at] = dates && Number.isFinite(Number(text)) ? dayOf(Number(text)) : text.slice(0, 300);
  }
  const count = num(kid(cache, 'ptCount'), 'val');
  if (count !== undefined) out.length = Math.max(out.length, Math.min(most, Math.max(0, count)));
  return out;
}

const plain = (value: string | undefined): number | null => (value === undefined || value.trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value));

function colorAt(at: number, look: Look): string { return themeColor(look, `accent${(at % 6) + 1}`); }

function colorIn(spPr: El | undefined, look: Look): string | undefined {
  const none: Rels = new Map();
  const fill = fillOf(spPr, look, none) ?? fillOf(kid(spPr, 'ln'), look, none);
  return fill?.kind === 'color' ? fill.color : fill?.kind === 'gradient' ? fill.stops[0]!.color : undefined;
}

/** The newer kinds (waterfall, tree map, funnel …) keep their numbers in a form of their own; they are shown as a table. */
function newerChart(root: El, look: Look): Chart | null {
  const chart = kid(root, 'chart');
  const names = new Map(kidsOf(down(chart, 'plotArea', 'plotAreaRegion'), 'series').map((one) => [get(kid(one, 'dataId'), 'val') ?? '', wordsOf(find(kid(one, 'tx'), 'v'))]));
  let labels: string[] = [];
  const series: Chart['series'] = [];
  for (const data of kidsOf(kid(root, 'chartData'), 'data').slice(0, SERIES)) {
    const points = (dim: El | undefined): string[] => kidsOf(kid(dim, 'lvl'), 'pt').slice(0, POINTS).map((pt) => wordsOf(pt).slice(0, 300));
    const said = points(kid(data, 'strDim'));
    if (said.length > labels.length) labels = said;
    series.push({ name: names.get(get(data, 'id') ?? '') ?? '', color: colorAt(series.length, look), values: points(kid(data, 'numDim')).map(plain) });
  }
  if (!series.some((one) => one.values.length)) return null;
  while (labels.length < Math.max(...series.map((one) => one.values.length))) labels.push(String(labels.length + 1));
  return { form: 'words', stacked: 'no', title: wordsOf(find(kid(chart, 'title'), 'rich')).trim().slice(0, 300), labels, series, slices: [], percent: false };
}

export function chartOf(root: El, look: Look): Chart | null {
  if (kid(root, 'chartData')) return newerChart(root, look);
  const chart = kid(root, 'chart');
  const plot = kid(chart, 'plotArea');
  const kinds = plot?.kids.filter((one) => one.name.endsWith('Chart')) ?? [];
  const first = kinds[0];
  if (!first) return null;
  const alike = kinds.every((one) => one.name === first.name);
  let form = alike ? FORMS[first.name] ?? 'words' : 'words';
  if (form === 'column' && get(kid(first, 'barDir'), 'val') === 'bar') form = 'bar';
  const grouping = get(kid(first, 'grouping'), 'val');

  const series: Chart['series'] = [];
  let labels: string[] = [];
  let slices: string[] = [];
  for (const ser of kinds.flatMap((one) => kidsOf(one, 'ser')).slice(0, SERIES)) {
    const at = series.length;
    const names = kept(kid(ser, 'cat') ?? kid(ser, 'xVal'), POINTS);
    const values = kept(kid(ser, 'val') ?? kid(ser, 'yVal'), POINTS);
    // The kept values may count dates, never themselves be one.
    const numbers = Array.from({ length: values.length }, (_one, i) => plain(values[i]));
    if (names.length > labels.length) labels = Array.from({ length: names.length }, (_one, i) => names[i] ?? '');
    const name = kept(kid(ser, 'tx'), 1)[0] ?? wordsOf(down(ser, 'tx', 'v'));
    series.push({ name, color: colorIn(kid(ser, 'spPr'), look) ?? colorAt(at, look), values: numbers });
    if (!at) {
      const own = new Map(kidsOf(ser, 'dPt').map((one) => [num(kid(one, 'idx'), 'val') ?? -1, colorIn(kid(one, 'spPr'), look)]));
      slices = numbers.map((_one, i) => own.get(i) ?? colorAt(i, look));
    }
  }
  if (!series.some((one) => one.values.some((value) => value !== null))) return null;
  const longest = Math.max(...series.map((one) => one.values.length));
  while (labels.length < longest) labels.push(String(labels.length + 1));
  if (form === 'pie' && series.length > 1) series.length = 1;

  const heading = kid(chart, 'title');
  const said = wordsOf(down(heading, 'tx', 'rich')).trim() || kept(kid(heading, 'tx'), 1)[0] || '';
  const title = said || (heading && series.length === 1 && get(kid(chart, 'autoTitleDeleted'), 'val') !== '1' ? series[0]!.name : '');
  const axis = kid(plot, 'valAx');
  const format = get(kid(axis, 'numFmt'), 'formatCode') ?? '';
  return {
    form, title: title.slice(0, 300), labels, series, slices,
    stacked: grouping === 'percentStacked' ? 'full' : grouping === 'stacked' ? 'yes' : 'no',
    percent: format.includes('%') || (/General|^$/.test(format) && wordsOf(find(down(first, 'ser', 'val'), 'formatCode')).includes('%')),
  };
}
