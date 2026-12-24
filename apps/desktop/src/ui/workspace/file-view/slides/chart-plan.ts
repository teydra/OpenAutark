// Where the parts of a chart lie (24.12.2026): the scale beside it with round numbers, the bars, the points of a line, the
// slices of a pie. The file holds only numbers and a kind; how large a label or a gap is, each program decides itself, and so
// do we.
// Owns: a chart's numbers to lengths. Never: the DOM (ChartDrawing.tsx).

import type { Chart } from './model.ts';

/** Round steps from below the least to above the largest number, at most seven of them. */
export function stepsOf(least: number, most: number): number[] {
  const [from, to] = [Math.min(0, least), Math.max(0, most)];
  const span = to - from;
  if (!Number.isFinite(span) || span <= 0) return [0, 1];
  const rough = span / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((one) => one * power).find((one) => one >= rough * 0.999) ?? power * 10;
  const out: number[] = [];
  for (let at = Math.floor(from / step + 1e-9); at <= Math.ceil(to / step - 1e-9) && out.length < 20; at++) out.push(Number((at * step).toPrecision(12)));
  return out;
}

/** Each series' value at each label, from where to where it is drawn: stacked ones stand on the ones before. */
export function spansOf(chart: Chart): [number, number][][] {
  const count = chart.labels.length;
  const [up, down] = [new Array<number>(count).fill(0), new Array<number>(count).fill(0)];
  const sums = chart.labels.map((_, at) => chart.series.reduce((sum, one) => sum + Math.abs(one.values[at] ?? 0), 0) || 1);
  return chart.series.map((one) => chart.labels.map((_, at) => {
    const raw = one.values[at] ?? 0;
    if (chart.stacked === 'no') return [0, raw];
    const value = chart.stacked === 'full' ? (raw / sums[at]!) * 100 : raw;
    const pile = value < 0 ? down : up;
    const from = pile[at]!;
    pile[at] = from + value;
    return [from, from + value];
  }));
}

/** A slice of a ring (or of a pie, with `inner` 0), from share to share of the whole, clockwise from the top. */
export function slice(cx: number, cy: number, r: number, inner: number, from: number, to: number): string {
  const end = Math.min(to, from + 0.9999); // a full circle would begin where it ends, and vanish
  const at = (share: number, far: number): string => `${round(cx + far * Math.sin(share * 2 * Math.PI))} ${round(cy - far * Math.cos(share * 2 * Math.PI))}`;
  const large = end - from > 0.5 ? 1 : 0;
  const outside = `M${at(from, r)}A${round(r)} ${round(r)} 0 ${large} 1 ${at(end, r)}`;
  return inner > 0 ? `${outside}L${at(end, inner)}A${round(inner)} ${round(inner)} 0 ${large} 0 ${at(from, inner)}z` : `${outside}L${round(cx)} ${round(cy)}z`;
}

export const round = (value: number): number => (Number.isFinite(value) ? Math.round(value * 100) / 100 : 0);

/** A table cell uses the unit of its own series, never that of a neighbouring column. */
export function chartCell(series: Chart['series'][number], at: number): string {
  const value = series.values[at];
  return typeof value === 'number' ? said(value, series.percent) : '';
}

/** A number for a person, short enough for a scale. */
export function said(value: number, percent: boolean): string {
  if (percent) return `${Number((value * 100).toFixed(1)).toLocaleString()}%`;
  return Math.abs(value) >= 1e6 ? value.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 }) : Number(value.toPrecision(6)).toLocaleString();
}

/** Every how manieth label has room beside the others. */
export const labelStep = (count: number, room: number, need: number): number => Math.max(1, Math.ceil((count * need) / Math.max(1, room)));
