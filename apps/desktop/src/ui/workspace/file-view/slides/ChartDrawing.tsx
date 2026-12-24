// A chart on a slide, drawn from its numbers (24.12.2026): the file holds no picture of it. Columns, bars, lines, areas, pies and
// rings; anything else stands there as a small table, so that no number is missing.
// Owns: that drawing. Never: reads the file, or lays out a slide.

import type { ComponentChildren } from 'preact';
import { labelStep, round, said, slice, spansOf, stepsOf } from './chart-plan.ts';
import { colorCss, px } from './looks.ts';
import type { Chart, Run } from './model.ts';

interface ChartProps { chart: Chart; text: Run; w: number; h: number; alt?: string | undefined }

/** Letters are about half as wide as they are high; a label longer than its room is cut with "…". */
const cut = (text: string, room: number, size: number): string => { const most = Math.max(1, Math.floor(room / (size * 0.55))); return text.length > most ? `${text.slice(0, Math.max(1, most - 1))}…` : text; };

export function ChartDrawing({ chart, text, w, h, alt }: ChartProps) {
  const size = Math.max(5, Math.min(text.size, h / 12));
  const style = { fontFamily: text.font, color: colorCss(text), fontSize: px(size) };
  const pie = chart.form === 'pie' || chart.form === 'ring';
  const names = pie ? chart.labels.map((name, at) => ({ name, color: chart.slices[at] ?? '#888888' })) : chart.series.length > 1 ? chart.series.map(({ name, color }) => ({ name, color })) : [];
  const title = chart.title || (!pie && chart.series.length === 1 ? chart.series[0]!.name : '');
  const about = alt || title || 'Chart';
  if (chart.form === 'words' || !chart.series.length || w < 40 || h < 40) return <div class="slides-chart" style={style}><Numbers chart={chart} title={title} /></div>;
  const [top, bottom] = [title ? size * 2.2 : size * 0.8, names.length ? size * 2 : 0];
  const room = { w, h: Math.max(10, h - top - bottom) };
  return (
    <div class="slides-chart" style={style}>
      {title && <div class="slides-chart-title" style={{ height: px(top) }}>{title}</div>}
      <svg width={w} height={room.h} role="img" aria-label={about} fill="currentColor" style={{ fontSize: px(size) }}>
        {pie ? <Pie chart={chart} {...room} /> : <Axes chart={chart} {...room} size={size} />}
      </svg>
      {names.length > 0 && (
        <div class="slides-chart-names" style={{ height: px(bottom) }}>
          {names.slice(0, 24).map(({ name, color }, at) => <span key={at}><i style={{ background: colorCss({ color, alpha: 1 }) }} />{name}</span>)}
        </div>
      )}
    </div>
  );
}

function Pie({ chart, w, h }: { chart: Chart; w: number; h: number }) {
  const r = Math.max(2, Math.min(w, h) / 2 - 4);
  const rings = chart.form === 'ring' ? chart.series.slice(0, 6) : chart.series.slice(0, 1);
  const hole = chart.form === 'ring' ? r * 0.5 : 0;
  const wide = (r - hole) / rings.length;
  const out: ComponentChildren[] = [];
  rings.forEach((ring, place) => {
    const sum = ring.values.reduce<number>((all, one) => all + Math.max(0, one ?? 0), 0) || 1;
    let from = 0;
    ring.values.forEach((value, at) => {
      const share = Math.max(0, value ?? 0) / sum;
      if (!share) return;
      const [inner, outer] = [hole + wide * place, hole + wide * (place + 1)];
      out.push(<path key={`${place}-${at}`} d={slice(w / 2, h / 2, outer, inner, from, from + share)} fill={colorCss({ color: chart.slices[at] ?? '#888888', alpha: 1 })} stroke="#ffffff" stroke-width="1" />);
      if (share >= 0.05) {
        const [turn, far] = [(from + share / 2) * 2 * Math.PI, inner + (outer - inner) * (inner ? 0.5 : 0.65)];
        out.push(<text key={`${place}-${at}-n`} x={round(w / 2 + far * Math.sin(turn))} y={round(h / 2 - far * Math.cos(turn))} text-anchor="middle" dominant-baseline="central" class="slides-chart-share">{Math.round(share * 100)}%</text>);
      }
      from += share;
    });
  });
  return <>{out}</>;
}

function Axes({ chart, w, h, size }: { chart: Chart; w: number; h: number; size: number }) {
  const flat = chart.form === 'bar'; // its labels stand on the left, its scale runs along the bottom
  const full = chart.stacked === 'full';
  const spans = spansOf(chart);
  let [least, most] = [0, 0];
  for (const row of spans) for (const [from, to] of row) { least = Math.min(least, from, to); most = Math.max(most, from, to); }
  const steps = full ? [0, 25, 50, 75, 100].concat(least < 0 ? [-50, -100] : []).sort((a, b) => a - b) : stepsOf(least, most);
  const [low, high] = [steps[0]!, steps[steps.length - 1]!];
  const word = (value: number): string => (full ? `${value}%` : said(value, chart.percent));

  const longest = (words: string[]): number => words.reduce((most, one) => Math.max(most, one.length), 0) * size * 0.58;
  const left = Math.min(w * 0.35, (flat ? longest(chart.labels) : longest(steps.map(word))) + size * 0.8);
  const area = { x: left, y: size * 0.6, w: Math.max(5, w - left - size), h: Math.max(5, h - size * 2.6) };
  const along = flat ? area.w : area.h;
  /** A value's place on the scale. */
  const at = (value: number): number => { const far = ((value - low) / (high - low || 1)) * along; return flat ? area.x + far : area.y + area.h - far; };

  const count = Math.max(1, chart.labels.length);
  const slot = (flat ? area.h : area.w) / count;
  const start = flat ? area.y : area.x;
  const every = labelStep(count, flat ? area.h : area.w, flat ? size * 1.3 : Math.min(longest(chart.labels) + size, size * 6));
  const middle = (place: number): number => start + slot * (place + 0.5);

  const marks: ComponentChildren[] = [];
  if (chart.form === 'column' || chart.form === 'bar') {
    const side = chart.stacked === 'no' ? chart.series.length : 1;
    const thick = (slot * 0.7) / side;
    spans.forEach((row, one) => row.forEach(([from, to], place) => {
      if (from === to) return;
      const across = start + slot * place + slot * 0.15 + (chart.stacked === 'no' ? thick * one : 0);
      const [a, b] = [at(from), at(to)];
      const [near, long] = [Math.min(a, b), Math.max(0.5, Math.abs(b - a))];
      const box = flat ? { x: near, y: across, width: long, height: thick } : { x: across, y: near, width: thick, height: long };
      marks.push(<rect key={`${one}-${place}`} x={round(box.x)} y={round(box.y)} width={round(box.width)} height={round(box.height)} fill={colorCss({ color: chart.series[one]!.color, alpha: 1 })} />);
    }));
  } else {
    spans.forEach((row, one) => {
      const color = colorCss({ color: chart.series[one]!.color, alpha: 1 });
      const there = (place: number): boolean => typeof chart.series[one]!.values[place] === 'number';
      if (chart.form === 'area') {
        const [over, under] = [row.map(([, to], place) => `${round(middle(place))} ${round(at(to))}`), row.map(([from], place) => `${round(middle(place))} ${round(at(from))}`).reverse()];
        marks.push(<path key={one} d={`M${over.join('L')}L${under.join('L')}z`} fill={color} fill-opacity={chart.stacked === 'no' ? 0.6 : 1} />);
        return;
      }
      let way = '';
      row.forEach(([, to], place) => { if (there(place)) way += `${place && there(place - 1) ? 'L' : 'M'}${round(middle(place))} ${round(at(to))}`; });
      marks.push(<path key={one} d={way} fill="none" stroke={color} stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round" />);
      if (count <= 40) row.forEach(([, to], place) => { if (there(place)) marks.push(<circle key={`${one}-${place}`} cx={round(middle(place))} cy={round(at(to))} r="2.6" fill={color} />); });
    });
  }

  return (
    <>
      {steps.map((step) => {
        const place = round(at(step));
        return flat
          ? <g key={step}><line x1={place} x2={place} y1={area.y} y2={area.y + area.h} class="slides-chart-line" /><text x={place} y={round(area.y + area.h + size * 1.2)} text-anchor="middle">{word(step)}</text></g>
          : <g key={step}><line x1={area.x} x2={area.x + area.w} y1={place} y2={place} class="slides-chart-line" /><text x={round(area.x - size * 0.4)} y={place} text-anchor="end" dominant-baseline="central">{word(step)}</text></g>;
      })}
      {marks}
      {chart.labels.map((label, place) => (place % every ? null : flat
        ? <text key={place} x={round(area.x - size * 0.4)} y={round(middle(place))} text-anchor="end" dominant-baseline="central">{cut(label, left - size * 0.6, size)}</text>
        : <text key={place} x={round(middle(place))} y={round(area.y + area.h + size * 1.2)} text-anchor="middle">{cut(label, slot * every - size * 0.4, size)}</text>))}
    </>
  );
}

/** A chart in numbers. */
function Numbers({ chart, title }: { chart: Chart; title: string }) {
  return (
    <>
      {title && <div class="slides-chart-title">{title}</div>}
      <table class="slides-chart-table">
        {chart.series.some((one) => one.name) && <thead><tr><th />{chart.series.map((one, at) => <th key={at}>{one.name}</th>)}</tr></thead>}
        <tbody>
          {chart.labels.map((label, at) => <tr key={at}><th>{label}</th>{chart.series.map((one, place) => { const value = one.values[at]; return <td key={place}>{typeof value === 'number' ? said(value, chart.percent) : ''}</td>; })}</tr>)}
        </tbody>
      </table>
    </>
  );
}
