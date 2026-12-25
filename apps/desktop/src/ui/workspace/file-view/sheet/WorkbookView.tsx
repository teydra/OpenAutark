// A workbook on the screen (24.12.2026): the sheet somebody chose, its tabs at the bottom where the thumb is, and between them
// what a cell says in full - on a phone a column is narrower than a sentence. What the file hides is counted and shown on
// request; what cannot be drawn here is said in a line, so nobody takes a part for the whole.
// Owns: the chosen sheet, the tapped cell, those lines. Never: reads a file, or draws a cell (Grid.tsx).

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { theme } from '../../../blocks/host.ts';
import { Icon, Spinner } from '../../../lib/ui.tsx';
import { whyNot } from '../Parsed.tsx';
import type { Paper } from './colours.ts';
import { Grid, type Tapped } from './Grid.tsx';
import { hiddenLine, layoutOf, widerThan, type Layout } from './layout.ts';
import { columnName, type Table, type Workbook } from './model.ts';
import { painter } from './paint.ts';
import { cellAt } from './tidy.ts';

/** A colour the page really shows ("rgb(43, 43, 43)") as #rrggbb. */
function shownColour(css: string, usual: string): string {
  const parts = /^rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(css)?.slice(1, 4);
  return parts ? `#${parts.map((part) => Number(part).toString(16).padStart(2, '0')).join('')}` : usual;
}

/** Asks the page itself how wide it writes numbers: a phone brings its own font. Ten times the size, so that no pixel is rounded away. */
function lettersOf(root: HTMLElement): number {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:130px;font-variant-numeric:tabular-nums';
  root.append(probe);
  const wide = widerThan((text) => { probe.textContent = text; return probe.offsetWidth / 10; });
  probe.remove();
  return wide;
}

interface Drawn { index: number; all: boolean; table?: Table; layout?: Layout; failed?: string }

export function WorkbookView({ book }: { book: Workbook }) {
  const root = useRef<HTMLDivElement>(null);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [all, setAll] = useState(false);
  const [index, setIndex] = useState(() => (book.sheets[book.active]?.hidden ? Math.max(0, book.sheets.findIndex((sheet) => !sheet.hidden)) : book.active));
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [tapped, setTapped] = useState<Tapped | null>(null);
  const look = theme.value;

  useLayoutEffect(() => {
    const { backgroundColor, color } = getComputedStyle(root.current!);
    const dark = look === 'dark';
    setPaper({ dark, ground: shownColour(backgroundColor, dark ? '#2b2b2b' : '#ffffff'), text: shownColour(color, dark ? '#ececec' : '#1a1a1a') });
  }, [look]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const table = await book.sheets[index].table();
      const layout = await layoutOf(table, all, root.current ? lettersOf(root.current) : 1);
      if (alive) setDrawn({ index, all, table, layout });
    })().catch((error: unknown) => {
      console.error('[file-view] sheet', error);
      if (alive) setDrawn({ index, all, failed: whyNot(error) });
    });
    return () => { alive = false; };
  }, [book, index, all]);

  const now = drawn?.index === index ? drawn : null; // while hidden rows are being laid out, the sheet stays as it was
  const scene = useMemo(() => (now?.table && now.layout && paper ? { table: now.table, layout: now.layout, paint: painter(paper) } : null), [now, paper]);
  const sheets = book.sheets.map((sheet, at) => ({ ...sheet, at })).filter((sheet) => all || !sheet.hidden || sheet.at === index);
  const hiddenSheets = book.sheets.filter((sheet) => sheet.hidden).length;
  const hides = hiddenLine(now?.layout?.hidden.rows ?? 0, now?.layout?.hidden.columns ?? 0, hiddenSheets);
  const notes = now?.table?.notes ?? [];
  const empty = scene && !scene.layout.rows.length;

  const showAll = (next: boolean) => {
    setAll(next);
    if (!next && book.sheets[index].hidden) { setIndex(Math.max(0, book.sheets.findIndex((sheet) => !sheet.hidden))); setTapped(null); }
  };
  const pick = (at: Tapped) => {
    const cell = cellAt(now?.table?.rows[at.row], at.col);
    const again = tapped && tapped.row === at.row && tapped.col === at.col && tapped.box === at.box;
    setTapped(again || !(at.box || cell?.text || cell?.note || cell?.link) ? null : at);
  };

  return (
    <div class="sheet-view" ref={root}>
      {now?.failed !== undefined ? <p class="sheet-none pane-note" role="status">Autark can't show this sheet.{now.failed ? ` ${now.failed}` : ''}</p>
        : !scene ? <div class="sheet-none"><Spinner label="Loading sheet" /></div>
          : empty ? <p class="sheet-none pane-note" role="status">{notes.length ? notes.join(' ') : scene.layout.hidden.rows ? 'Every row of this sheet is hidden.' : 'This sheet is empty.'}</p>
            : <Grid key={index} scene={scene} name={book.sheets[index].name} picked={tapped} onPick={pick} />}
      {tapped && scene && !empty && <Reading table={scene.table} at={tapped} onClose={() => setTapped(null)} />}
      {(hides || (notes.length > 0 && !empty)) && (
        <div class="sheet-lines-below">
          {!empty && notes.map((note) => <p key={note}>{note}</p>)}
          {hides && <p>{all ? 'Hidden parts are shown.' : `${hides}.`} <button type="button" class="text-button" onClick={() => showAll(!all)}>{all ? 'Hide them again' : 'Show'}</button></p>}
        </div>
      )}
      {(sheets.length > 1 || hiddenSheets > 0) && (
        <div class="sheet-tabs" role="tablist" aria-label="Sheets">
          {sheets.map((sheet) => (
            <button key={sheet.at} type="button" role="tab" class={`sheet-tab${sheet.at === index ? ' selected' : ''}`} aria-selected={sheet.at === index}
              ref={sheet.at === index ? (tab) => tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
              onClick={() => { setIndex(sheet.at); setTapped(null); }}>{sheet.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What the tapped cell says, whole: its text, what somebody noted on it, where its link leads. */
function Reading({ table, at, onClose }: { table: Table; at: Tapped; onClose(): void }) {
  const cell = at.box === undefined ? cellAt(table.rows[at.row], at.col) : undefined;
  return (
    <div class="sheet-reading" role="region" aria-label="Cell" aria-live="polite">
      <span class="sheet-address">{at.box === undefined ? `${columnName(at.col)}${at.row + 1}` : 'Text box'}</span>
      <div class="sheet-words">
        <p>{(at.box ?? cell?.text ?? '').trim()}</p>
        {cell?.note && <p class="sheet-said">Note: {cell.note}</p>}
        {cell?.link && <p><a href={cell.link} target="_blank" rel="noreferrer noopener">{cell.link}</a></p>}
      </div>
      <button type="button" class="icon-button sheet-close" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
    </div>
  );
}
