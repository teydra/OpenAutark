// One sheet on the screen (24.12.2026): a single scroller for both directions, with the column letters, the row numbers and the
// frozen rows and columns held in place by the browser itself, so they never lag behind the finger. Only the rows and columns
// near the screen are on the page. Two fingers zoom, as in a PDF.
// Owns: which stretch is drawn, the letters and numbers, which cell a tap means. Never: a cell's look (Cells.tsx).

import type { JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useZoom } from '../pdf/zoom.ts';
import { boxOf, Pane, type Scene } from './Cells.tsx';
import { frozenWithin, mergeOver, numbersWidth, placeAt, rowPlaceAt } from './layout.ts';
import { columnName } from './model.ts';
import { px } from './paint.ts';

/** The height of the line with the column letters. */
const LETTERS = 24;
const BLOCK = 16;
const COLUMNS = 4; // columns come and go by so many, so a slow scroll does not draw at every step
/** The smallest zoom, for an overview: letters of 8 px, which Android's web view does not go below. */
const LEAST = 0.62;

/** What is drawn: places in layout.rows, columns, and how much of the frozen part fits this screen. */
interface Seen { from: number; to: number; first: number; last: number; rows: number; columns: number }

/** What somebody tapped: a cell, or the text box over it. */
export interface Tapped { row: number; col: number; box?: string }

const same = (one: Seen | null, other: Seen): boolean => !!one && (Object.keys(other) as (keyof Seen)[]).every((key) => one[key] === other[key]);
/** The sheet's pixel on this screen: the chosen text size times the zoom. */
const unitOf = (host: HTMLElement): number => (parseFloat(getComputedStyle(host).getPropertyValue('--ui-text')) || 1) * (Number(host.style.getPropertyValue('--zoom')) || 1);

export function Grid({ scene, name, picked, onPick }: { scene: Scene; name: string; picked: Tapped | null; onPick(at: Tapped): void }) {
  const { table, layout } = scene;
  const { left, top } = layout;
  const view = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const numbers = numbersWidth(table);
  const columns = left.length - 1;
  useZoom(view, LEAST);

  useLayoutEffect(() => {
    const host = view.current!;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const unit = unitOf(host);
      const width = host.clientWidth / unit;
      const height = host.clientHeight / unit;
      const frozen = frozenWithin(layout, table.frozen, { width: width - numbers, height: height - LETTERS });
      const x = host.scrollLeft / unit;
      const y = host.scrollTop / unit;
      const next: Seen = {
        ...frozen,
        from: Math.max(rowPlaceAt(layout, top[frozen.rows]), Math.floor(rowPlaceAt(layout, y + top[frozen.rows] - height * 0.75) / BLOCK) * BLOCK),
        to: Math.min(layout.rows.length, (Math.floor(rowPlaceAt(layout, y + height * 1.75) / BLOCK) + 1) * BLOCK),
        first: Math.max(frozen.columns, Math.floor(placeAt(left, x + left[frozen.columns] - width * 0.4) / COLUMNS) * COLUMNS),
        last: Math.min(columns, (Math.floor(placeAt(left, x + width * 1.4) / COLUMNS) + 1) * COLUMNS),
      };
      setSeen((old) => (same(old, next) ? old : next));
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    host.addEventListener('scroll', soon, { passive: true });
    const watch = new ResizeObserver(soon); // the canvas grows with the zoom, also where nothing scrolls
    watch.observe(host);
    watch.observe(host.firstElementChild!);
    return () => { cancelAnimationFrame(frame); host.removeEventListener('scroll', soon); watch.disconnect(); };
  }, [layout]);

  // what is written under the table takes room away: the tapped cell stays in sight
  useLayoutEffect(() => {
    const host = view.current!;
    if (!picked || !seen || picked.row < seen.rows) return;
    const lower = (LETTERS + Math.min(top[picked.row + 1], top[picked.row] + 60)) * unitOf(host) - host.clientHeight;
    if (host.scrollTop < lower) host.scrollTo({ top: lower + 8, behavior: 'instant' });
  }, [picked]);

  const tap = (event: MouseEvent) => {
    const host = view.current!;
    if (!seen || String(getSelection() ?? '')) return; // somebody marks a text to copy it
    const unit = unitOf(host);
    const frame = host.getBoundingClientRect();
    let x = (event.clientX - frame.left) / unit - numbers;
    let y = (event.clientY - frame.top) / unit - LETTERS;
    if (x < 0 || y < 0) return;
    if (x >= left[seen.columns]) x += host.scrollLeft / unit;
    if (y >= top[seen.rows]) y += host.scrollTop / unit;
    if (x >= left[columns] || y >= top[table.rows.length]) return;
    const row = placeAt(top, y);
    const col = placeAt(left, x);
    const box = table.floats.find((float) => { const [l, t, r, b] = boxOf(float, layout); return !!float.text && x >= l && x < r && y >= t && y < b; });
    const merge = mergeOver(layout.mergesAt(row), col);
    onPick({ row: merge?.row ?? row, col: merge?.col ?? col, ...(box ? { box: box.text } : {}) });
  };

  const across = numbers + (seen ? left[seen.columns] : 0);
  const down = LETTERS + (seen ? top[seen.rows] : 0);
  return (
    <div class="sheet-scroll" ref={view} tabIndex={0} role="region" aria-label={name} onClick={tap}>
      <div class={`sheet-canvas${table.grid ? ' has-grid' : ''}`} style={{ width: px(numbers + left[columns]), height: px(LETTERS + top[table.rows.length]) }}>
        {seen && <Panes scene={scene} seen={seen} numbers={numbers} across={across} down={down} picked={picked} />}
      </div>
    </div>
  );
}

function Panes({ scene, seen, numbers, across, down, picked }: { scene: Scene; seen: Seen; numbers: number; across: number; down: number; picked: Tapped | null }) {
  const { left, top } = scene.layout;
  const frozenRows = rowPlaceAt(scene.layout, top[seen.rows]);
  const [x, y] = [left[seen.columns], top[seen.rows]];
  const pane = { scene, picked, step: BLOCK };
  const wide = { first: seen.first, last: seen.last, x };
  const narrow = { first: 0, last: seen.columns, x: 0 };
  const tall = { from: seen.from, to: seen.to, y };
  const short = { from: 0, to: frozenRows, y: 0 };
  return (
    <>
      <div class={`sheet-head${seen.rows ? ' is-frozen' : ''}`} style={{ height: px(down) }}>
        <div class={`sheet-corner${seen.columns ? ' is-frozen' : ''}`} style={{ width: px(across) }}>
          <div class="sheet-letters" style={{ left: px(numbers), height: px(LETTERS) }}><Letters left={left} {...narrow} /></div>
          <div class="sheet-numbers" style={{ top: px(LETTERS), width: px(numbers) }}><Numbers scene={scene} {...short} /></div>
          <div class="sheet-pane" style={{ left: px(numbers), top: px(LETTERS) }}><Pane {...pane} {...narrow} {...short} /></div>
        </div>
        <div class="sheet-letters" style={{ left: px(across), height: px(LETTERS) }}><Letters left={left} {...wide} /></div>
        <div class="sheet-pane" style={{ left: px(across), top: px(LETTERS) }}><Pane {...pane} {...wide} {...short} /></div>
      </div>
      <div class={`sheet-side${seen.columns ? ' is-frozen' : ''}`} style={{ width: px(across), height: `calc(100% - ${px(down)})` }}>
        <div class="sheet-numbers" style={{ top: '0', width: px(numbers) }}><Numbers scene={scene} {...tall} /></div>
        <div class="sheet-pane" style={{ left: px(numbers), top: '0' }}><Pane {...pane} {...narrow} {...tall} /></div>
      </div>
      <div class="sheet-pane" style={{ left: px(across), top: px(down) }}><Pane {...pane} {...wide} {...tall} /></div>
    </>
  );
}

function Letters({ left, first, last, x }: { left: Float64Array; first: number; last: number; x: number }) {
  const out: JSX.Element[] = [];
  for (let col = first; col < last; col++) if (left[col + 1] > left[col]) out.push(<span key={col} style={`left:${px(left[col] - x)};width:${px(left[col + 1] - left[col])};`}>{columnName(col)}</span>);
  return <>{out}</>;
}

function Numbers({ scene, from, to, y }: { scene: Scene; from: number; to: number; y: number }) {
  const { rows, top } = scene.layout;
  const out: JSX.Element[] = [];
  for (let place = from; place < to; place++) {
    const at = rows[place];
    out.push(<span key={at} style={`top:${px(top[at] - y)};height:${px(top[at + 1] - top[at])};`}>{at + 1}</span>);
  }
  return <>{out}</>;
}
