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

function cacheOf(holder: El | undefined): El | undefined {
  const ref = holder?.kids[0];
  return /Cache$|Lit$/.test(ref?.name ?? '') ? ref : ref?.kids.find((one) => /Cache$/.test(one.name));
}

/** A General axis leaves the unit to the series, and one that only copies its first series says nothing about the others. A quoted,
 *  escaped or space-wide % is just a label. */
function percentOf(axis: El | undefined, holder: El | undefined): boolean {
  const open = (code: string): boolean => !code || /^General$/i.test(code);
  const format = kid(axis, 'numFmt');
  const said = get(format, 'formatCode')?.trim() ?? '';
  const own = wordsOf(kid(cacheOf(holder), 'formatCode')).trim();
  const code = open(said) || (/^(1|true)$/.test(get(format, 'sourceLinked') ?? '') && !open(own)) ? own : said;
  return code.length <= 1_000 && code.replace(/"[^"]*"|[\\_*].|\[[^\]]*\]/g, '').includes('%');
}

/** The kept values below c:cat, c:val and their like, each at its place. */
function kept(holder: El | undefined, most: number): (string | undefined)[] {
  const cache = cacheOf(holder);
  if (!cache) return [];
  const format = wordsOf(kid(cache, 'formatCode'));
  const dates = format.length <= 1_000 && /[dy]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]/g, '')) && /Cache$|Lit$/.test(cache.name) && cache.name.startsWith('num');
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
    series.push({ name: names.get(get(data, 'id') ?? '') ?? '', color: colorAt(series.length, look), values: points(kid(data, 'numDim')).map(plain), percent: false });
  }
  if (!series.some((one) => one.values.length)) return null;
  while (labels.length < Math.max(...series.map((one) => one.values.length))) labels.push(String(labels.length + 1));
  return { form: 'words', stacked: 'no', title: wordsOf(find(kid(chart, 'title'), 'rich')).trim().slice(0, 300), labels, series, slices: [] };
}

export function chartOf(root: El, look: Look): Chart | null {
  if (kid(root, 'chartData')) return newerChart(root, look);
  const chart = kid(root, 'chart');
  const plot = kid(chart, 'plotArea');
  const kinds = plot?.kids.filter((one) => one.name.endsWith('Chart')) ?? [];
  const first = kinds[0];
  if (!first) return null;
  // A chart group names its axes by ID; their order in plotArea says nothing about which series they measure.
  const axes = kidsOf(plot, 'valAx');
  const byId = new Map(axes.map((axis) => [get(kid(axis, 'axId'), 'val'), axis]));
  const alike = axes.length <= 1 && kinds.every((one) => one.name === first.name);
  let form = alike ? FORMS[first.name] ?? 'words' : 'words';
  if (form === 'column' && get(kid(first, 'barDir'), 'val') === 'bar') form = 'bar';
  const grouping = get(kid(first, 'grouping'), 'val');

  const series: Chart['series'] = [];
  let labels: string[] = [];
  let slices: string[] = [];
  const groups = new Set<string>();
  for (const kind of kinds) {
    const ids = kidsOf(kind, 'axId').map((id) => get(id, 'val') ?? '');
    groups.add(ids.join(','));
    // Scatter and bubble charts have two value axes: x first, then y. Only yVal is in the values column.
    const linked = (kind.name === 'scatterChart' || kind.name === 'bubbleChart' ? ids.slice(1) : ids)
      .map((id) => byId.get(id)).filter((axis) => axis !== undefined);
    // Stacked to 100%, the axis counts shares of the pile; the kept values are still orders or euros.
    const shares = get(kid(kind, 'grouping'), 'val') === 'percentStacked';
    const axis = shares ? undefined : linked.length === 1 ? linked[0] : !ids.length && kinds.length === 1 && axes.length === 1 ? axes[0] : undefined;
    for (const ser of kidsOf(kind, 'ser').slice(0, SERIES - series.length)) {
      const at = series.length;
      const names = kept(kid(ser, 'cat') ?? kid(ser, 'xVal'), POINTS);
      const holder = kid(ser, 'val') ?? kid(ser, 'yVal');
      const values = kept(holder, POINTS);
      // The kept values may count dates, never themselves be one.
      const numbers = Array.from({ length: values.length }, (_one, i) => plain(values[i]));
      if (names.length > labels.length) labels = Array.from({ length: names.length }, (_one, i) => names[i] ?? '');
      const name = kept(kid(ser, 'tx'), 1)[0] ?? wordsOf(down(ser, 'tx', 'v'));
      series.push({ name, color: colorIn(kid(ser, 'spPr'), look) ?? colorAt(at, look), values: numbers, percent: percentOf(axis, holder) });
      if (!at) {
        const own = new Map(kidsOf(ser, 'dPt').map((one) => [num(kid(one, 'idx'), 'val') ?? -1, colorIn(kid(one, 'spPr'), look)]));
        slices = numbers.map((_one, i) => own.get(i) ?? colorAt(i, look));
      }
    }
  }
  if (groups.size > 1 || (grouping !== 'percentStacked' && series.some((one) => one.percent !== series[0]!.percent))) form = 'words';
  if (!series.some((one) => one.values.some((value) => value !== null))) return null;
  const longest = Math.max(...series.map((one) => one.values.length));
  while (labels.length < longest) labels.push(String(labels.length + 1));
  if (form === 'pie' && series.length > 1) series.length = 1;

  const heading = kid(chart, 'title');
  const said = wordsOf(down(heading, 'tx', 'rich')).trim() || kept(kid(heading, 'tx'), 1)[0] || '';
  const title = said || (heading && series.length === 1 && get(kid(chart, 'autoTitleDeleted'), 'val') !== '1' ? series[0]!.name : '');
  return {
    form, title: title.slice(0, 300), labels, series, slices,
    stacked: grouping === 'percentStacked' ? 'full' : grouping === 'stacked' ? 'yes' : 'no',
  };
}
