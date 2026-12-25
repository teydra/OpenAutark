// A chart inside an OpenDocument presentation (24.12.2026): a small document of its own that holds its numbers as a table and says
// which cells are a series, its name and the labels. As with PowerPoint's (pptx/chart.ts) the usual forms are drawn, any other
// becomes its numbers.
// Owns: an embedded chart's content.xml to a Chart. Never: draws.

import { colorOf } from '../colors.ts';
import type { Chart } from '../model.ts';
import { down, find, get, kid, kidsOf, num, wordsOf } from '../tree.ts';
import type { El } from '../tree.ts';
import { Styles, said } from './styles.ts';
import type { Chain } from './styles.ts';

const SERIES = 40;
const POINTS = 1_000;
const FORMS: Record<string, Chart['form']> = { bar: 'column', line: 'line', area: 'area', circle: 'pie', ring: 'ring' };
/** What LibreOffice colours a series with when nothing says so. */
const COLORS = ['#004586', '#ff420e', '#ffd320', '#579d1c', '#7e0021', '#83caff', '#314004', '#aecf00', '#4b1f6f', '#ff950e', '#c5000b', '#0084d1'];
const colorAt = (at: number): string => COLORS[at % COLORS.length]!;

interface Value { text: string; value: number | null }

/** The chart's own table as rows of values; row 0 and column 0 usually hold the names. */
function gridOf(table: El | undefined): Value[][] {
  const out: Value[][] = [];
  const walk = (el: El, depth: number): void => {
    for (const one of el.kids) {
      if (one.name === 'table-row') {
        const row: Value[] = [];
        for (const cell of one.kids) {
          if (cell.name !== 'table-cell' && cell.name !== 'covered-table-cell') continue;
          const number = num(cell, 'office:value');
          const text = kidsOf(cell, 'p').map(wordsOf).join(' ').trim().slice(0, 300);
          const times = Math.max(1, num(cell, 'table:number-columns-repeated') ?? 1);
          for (let i = 0; i < times && row.length < POINTS; i++) row.push({ text: text || (number === undefined ? '' : String(number)), value: number ?? null });
        }
        const times = Math.max(1, num(one, 'table:number-rows-repeated') ?? 1);
        for (let i = 0; i < times && out.length <= POINTS; i++) out.push(row);
      } else if (depth < 4 && one.name.startsWith('table-') && one.name.includes('row')) walk(one, depth + 1);
    }
  };
  if (table) walk(table, 0);
  return out;
}

const columnOf = (letters: string): number => [...letters].reduce((sum, one) => sum * 26 + one.charCodeAt(0) - 64, 0) - 1;

/** The cells a range names ("local-table.$B$2:.$B$5"), down a column or along a row. */
function cellsOf(range: string | undefined, grid: Value[][]): Value[] | undefined {
  const first = range?.trim().slice(0, 300).split(/\s+/)[0] ?? '';
  const ends = first.split(':').map((one) => /\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(one));
  const [from, to = from] = ends;
  if (!from || !to) return undefined;
  const [left, top, right, bottom] = [columnOf(from[1]!), Number(from[2]) - 1, columnOf(to[1]!), Number(to[2]) - 1];
  const out: Value[] = [];
  const none: Value = { text: '', value: null };
  if (left === right) for (let row = top; row <= bottom && out.length < POINTS; row++) out.push(grid[row]?.[left] ?? none);
  else for (let col = left; col <= right && out.length < POINTS; col++) out.push(grid[top]?.[col] ?? none);
  return out;
}

const colorIn = (chain: Chain, thin: boolean): string | undefined => {
  const of = (name: string): string | undefined => colorOf(said(chain, 'graphic-properties', name));
  return thin ? of('svg:stroke-color') ?? of('draw:fill-color') : of('draw:fill-color') ?? of('svg:stroke-color');
};

/** `root`: the embedded document; null when it is no chart, or one without a number. */
export function chartOf(root: El): Chart | null {
  const chart = down(root, 'body', 'chart', 'chart');
  const plot = kid(chart, 'plot-area');
  if (!chart || !plot) return null;
  const styles = new Styles([kid(root, 'automatic-styles'), kid(root, 'styles')], []);
  const chainOf = (el: El | undefined): Chain => styles.chain('chart', get(el, 'chart:style-name'));
  const rule = (name: string): string | undefined => said(chainOf(plot), 'chart-properties', name);
  const kindOf = (el: El): string => (get(el, 'chart:class') ?? '').replace(/^chart:/, '');
  const grid = gridOf(kid(chart, 'table'));

  const all = kidsOf(plot, 'series').slice(0, SERIES);
  const kind = kindOf(chart);
  let form: Chart['form'] = all.every((one) => !kindOf(one) || kindOf(one) === kind) ? FORMS[kind] ?? 'words' : 'words';
  if (form === 'column' && rule('chart:vertical') === 'true') form = 'bar';

  const axes = kidsOf(plot, 'axis').filter((one) => get(one, 'chart:dimension') === 'y');
  if (axes.length > 1) form = 'words';
  const percentages = new Set(kidsOf(kid(root, 'automatic-styles'), 'percentage-style').map((one) => get(one, 'style:name')));
  const shares = rule('chart:percentage') === 'true'; // the axis then counts shares of the pile, the table still holds the values themselves
  let slices: string[] = [];
  const series = all.map((one, at): Chart['series'][number] => {
    const cells = cellsOf(get(one, 'chart:values-cell-range-address'), grid) ?? grid.slice(1).map((row) => row[at + 1] ?? { text: '', value: null });
    const chain = chainOf(one);
    const color = colorIn(chain, form === 'line') ?? colorAt(at);
    if (!at) {
      const own: (string | undefined)[] = [];
      for (const point of kidsOf(one, 'data-point')) {
        const said = colorIn(chainOf(point), false);
        for (let i = Math.min(POINTS, num(point, 'chart:repeated') ?? 1); i > 0 && own.length < cells.length; i--) own.push(said);
      }
      slices = cells.map((_cell, i) => own[i] ?? colorAt(i));
    }
    const name = cellsOf(get(one, 'chart:label-cell-address'), grid)?.[0]?.text ?? grid[0]?.[at + 1]?.text ?? '';
    const attached = get(one, 'chart:attached-axis');
    const axis = attached ? axes.find((item) => get(item, 'chart:name') === attached) : axes.length === 1 ? axes[0] : undefined;
    const format = get(chainOf(axis)[0], 'style:data-style-name');
    return { name, color, values: cells.map((cell) => cell.value), percent: !shares && format !== undefined && percentages.has(format) };
  });
  if (series.some((one) => one.percent !== series[0]!.percent)) form = 'words';
  if (!series.some((one) => one.values.some((value) => value !== null))) return null;
  if (form === 'pie') series.length = 1;

  const named = cellsOf(get(find(plot, 'categories'), 'table:cell-range-address'), grid);
  const labels = (named ?? grid.slice(1).map((row) => row[0] ?? { text: '', value: null })).map((cell) => cell.text);
  const longest = Math.max(...series.map((one) => one.values.length));
  while (labels.length < longest) labels.push(String(labels.length + 1));
  return {
    form, title: wordsOf(kid(chart, 'title')).replace(/\s+/g, ' ').trim().slice(0, 300), labels, series, slices,
    stacked: shares ? 'full' : rule('chart:stacked') === 'true' ? 'yes' : 'no',
  };
}
