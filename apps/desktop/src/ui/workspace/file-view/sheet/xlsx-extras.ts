// What lies around the cells of an Excel sheet, each in a part of its own (24.12.2026): links to the web, notes, the colours of
// an area made a "table", pictures and text boxes. A chart is counted and named in a line; its numbers stand in the cells.
// Owns: those parts of one sheet. Never: a value of a cell, or fetches what a link names.

import { attr, localName, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import type { Zip } from '../unzip.ts';
import { tinted } from './colours.ts';
import { safeLink, SHEET_LIMITS, type Cell, type Look, type Merge, type Spot, type Table } from './model.ts';
import { notShown, pictureOf } from './pictures.ts';
import { areaOf, refOf } from './refs.ts';
import { cellAt, putCell } from './tidy.ts';
import type { Shared } from './xlsx.ts';

const NOTES_MAX = 5_000;
const EMU = 9_525; // Office's unit of length, in one CSS pixel

export async function readExtras(shared: Shared, part: string, table: Table, links: { ref: string; id?: string }[], remaining: number): Promise<void> {
  const { zip } = shared;
  const rels = await zip.rels(part);
  if (links.length) putLinks(table, links, await webTargets(zip, part));
  for (const kind of ['/comments', '/threadedComment']) { // an answered note stands in both; the second has it whole
    for (const rel of rels) if (rel.type.endsWith(kind)) putNotes(table, await zip.text(rel.target), kind === '/comments' ? 't' : 'text');
  }
  for (const rel of rels) {
    if (!remaining) break;
    if (rel.type.endsWith('/table')) remaining -= dress(table, await zip.text(rel.target), shared.theme, remaining);
  }
  for (const rel of rels) if (rel.type.endsWith('/drawing')) await putDrawings(zip, rel.target, table);
}

/** The addresses a sheet's links lead to, by their id. Zip.rels leaves them out: nothing else may ever follow them. */
async function webTargets(zip: Zip, part: string): Promise<Map<string, string>> {
  const cut = part.lastIndexOf('/');
  const out = new Map<string, string>();
  for (const token of xmlTokens(await zip.text(`${part.slice(0, cut)}/_rels/${part.slice(cut + 1)}.rels`) ?? '')) {
    if (token.kind !== 'open' || localName(token.name) !== 'Relationship' || attr(token.attrs, 'TargetMode') !== 'External') continue;
    const link = safeLink(attr(token.attrs, 'Target'));
    if (link) out.set(attr(token.attrs, 'Id') ?? '', link);
  }
  return out;
}

function putLinks(table: Table, links: { ref: string; id?: string }[], targets: Map<string, string>): void {
  let steps = 500_000;
  for (const { ref, id } of links) {
    const link = id && targets.get(id);
    const area = link ? areaOf(ref) : undefined;
    if (!link || !area) continue;
    for (let at = area.row; at < Math.min(table.rows.length, area.row + area.rows) && steps > 0; at++) {
      for (const cell of table.rows[at]?.cells ?? []) {
        steps--;
        if (cell.text && cell.col >= area.col && cell.col < area.col + area.cols) cell.link = link;
      }
      steps--;
    }
  }
}

function putNotes(table: Table, xml: string | undefined, tag: 't' | 'text'): void {
  const notes = new Map<string, string>();
  let ref = '';
  let text = '';
  let inside = false;
  for (const token of xmlTokens(xml ?? '')) {
    if (token.kind === 'text') { if (inside) text += token.text; continue; }
    const name = localName(token.name);
    if (name === tag) inside = token.kind === 'open' && !token.empty;
    else if (name === 'comment' || name === 'threadedComment') {
      if (token.kind === 'open') { ref = attr(token.attrs, 'ref') ?? ''; text = ''; }
      else if (ref && text.trim() && notes.size < NOTES_MAX) notes.set(ref, notes.has(ref) ? `${notes.get(ref)}\n\n${text.trim()}` : text.trim());
    }
  }
  for (const [place, note] of notes) {
    const { row, col } = refOf(place);
    if (row < 0 || col < 0 || row >= SHEET_LIMITS.rows || col >= SHEET_LIMITS.columns) continue;
    const cell = cellAt(table.rows[row], col);
    if (cell) cell.note = note;
    else putCell(table, row, { col, text: '', kind: 'text', note });
  }
}

// ---- An area made a table: the program draws its colours, the cells do not have them ----

interface Dress { head: Look; stripe?: Look; body?: Look; total: Look }

/** The look of one of Excel's sixty named table styles, close enough to know the table again. */
function dressOf(style: string, theme: (string | undefined)[]): Dress | undefined {
  const [, kind, digits] = /^TableStyle(Light|Medium|Dark)(\d+)$/.exec(style) ?? [];
  if (!kind) return undefined;
  const number = Number(digits) - 1;
  const block = Math.floor(number / 7);
  const place = number % 7;
  const strong = place ? theme[3 + place] ?? '#4472c4' : '#000000';
  const pale = (share: number) => (place ? tinted(strong, share) : tinted('#808080', share));
  const line = { width: 1 as const, kind: 'solid' as const, color: strong };
  const total: Look = { bold: true, top: line };
  const filled: Look = { bold: true, fill: strong, ink: '#ffffff' };
  if (kind === 'Light' && block !== 1) return { head: { bold: true, top: line, bottom: line }, stripe: { fill: pale(0.8) }, total };
  if (kind === 'Light') return { head: filled, stripe: { top: line, bottom: line }, total };
  if (block === 1) return { head: filled, body: { fill: pale(0.8) }, stripe: { fill: pale(0.6) }, total: { ...filled } };
  if (block === 2) return { head: filled, stripe: { fill: '#d9d9d9' }, total };
  if (block === 3) return { head: { bold: true, fill: pale(0.8) }, body: { fill: pale(0.8) }, stripe: { fill: pale(0.6) }, total };
  return { head: filled, stripe: { fill: pale(0.8) }, total };
}

function dress(table: Table, xml: string | undefined, theme: (string | undefined)[], remaining: number): number {
  let area: Merge | undefined;
  let head = 1;
  let foot = 0;
  let style = '';
  let stripes = false;
  for (const token of xmlTokens(xml ?? '')) {
    if (token.kind !== 'open') continue;
    const name = localName(token.name);
    if (name === 'table') {
      area = areaOf(attr(token.attrs, 'ref'));
      head = Number(attr(token.attrs, 'headerRowCount') ?? 1);
      foot = Number(attr(token.attrs, 'totalsRowCount') ?? 0);
    } else if (name === 'tableStyleInfo') {
      style = attr(token.attrs, 'name') ?? '';
      stripes = /^(1|true)$/.test(attr(token.attrs, 'showRowStripes') ?? '');
    }
  }
  const looks = dressOf(style, theme);
  // Charge the whole range once, against the same allowance as the sheet's own coloured blanks.
  if (!area || !looks || area.col + area.cols > SHEET_LIMITS.columns || area.row >= SHEET_LIMITS.rows) return 0;
  const size = area.rows * area.cols;
  if (!Number.isFinite(size) || size > remaining) return 0;
  const last = Math.min(area.row + area.rows, SHEET_LIMITS.rows);
  const made = new Map<Look, Map<Look | undefined, Look>>();
  for (let at = area.row; at < last; at++) {
    const inside = at - area.row;
    const under = inside < head ? looks.head : at >= area.row + area.rows - foot ? looks.total : stripes && (inside - head) % 2 === 0 ? looks.stripe : looks.body;
    if (under) layer(table, at, area, under, made);
  }
  return size;
}

/** Puts `under` beneath the own looks of a row's cells inside `area`; what a cell says itself stays. */
function layer(table: Table, at: number, area: Merge, under: Look, made: Map<Look, Map<Look | undefined, Look>>): void {
  const row = (table.rows[at] ??= { cells: [] });
  const end = area.col + area.cols;
  const known = new Map(row.cells.map((cell) => [cell.col, cell]));
  const looks = made.get(under) ?? new Map<Look | undefined, Look>();
  made.set(under, looks);
  const cells: Cell[] = [];
  for (let col = area.col; col < end; col++) {
    const cell = known.get(col) ?? { col, text: '', kind: 'text' as const };
    let look = looks.get(cell.look);
    if (!look) { look = { ...under, ...cell.look }; looks.set(cell.look, look); }
    cells.push({ ...cell, look });
  }
  row.cells = [...row.cells.filter((cell) => cell.col < area.col), ...cells, ...row.cells.filter((cell) => cell.col >= end)];
}

// ---- Pictures, text boxes, charts ----

interface Anchor { from?: Spot; to?: Spot; size?: { width: number; height: number }; pictures: string[]; text: string; charts: number; drawings: number; hidden: boolean }

async function putDrawings(zip: Zip, part: string, table: Table): Promise<void> {
  const xml = await zip.text(part);
  const rels = await zip.rels(part);
  const lost = { chart: 0, drawing: 0, picture: 0 };
  for (const anchor of anchorsOf(xml ?? '')) {
    if (anchor.hidden) continue;
    lost.chart += anchor.charts;
    lost.drawing += anchor.drawings;
    const { from, to, size } = anchor;
    if (!from || table.floats.length >= SHEET_LIMITS.floats) { lost.picture += anchor.pictures.length; continue; }
    const place = { from, ...(to ? { to } : { size: size ?? { width: 200, height: 100 } }) };
    // several pictures in one group: where each one lies inside it is not worked out here
    const id = anchor.pictures.length === 1 ? anchor.pictures[0] : undefined;
    const picture = id && pictureOf(await zip.read(rels.find((rel) => rel.id === id)?.target ?? ''));
    if (picture) table.floats.push({ ...place, picture });
    else lost.picture += anchor.pictures.length;
    if (anchor.text) table.floats.push({ ...place, text: anchor.text });
  }
  for (const [what, count] of Object.entries(lost)) if (count) table.notes.push(notShown(count, what));
}

function* anchorsOf(xml: string): Generator<Anchor> {
  let anchor: Anchor | undefined;
  let spot: Spot | undefined;
  let field = '';
  let object = 0; // how deep inside a shape, a picture or a frame
  let skipping = 0; // the stand-in for programs that do not know a newer kind of drawing
  let words = false;
  let taken = false; // this picture's file is known (a drawing in it may name a second one)
  let said = '';
  for (const token of xmlTokens(xml)) {
    if (token.kind === 'text') {
      if (skipping || !anchor) continue;
      if (words) said += token.text;
      else if (spot && field) {
        const value = Number(token.text) || 0;
        if (field === 'col') spot.col = Math.max(0, value);
        else if (field === 'row') spot.row = Math.max(0, value);
        else if (field === 'colOff') spot.dx = value / EMU;
        else if (field === 'rowOff') spot.dy = value / EMU;
      }
      continue;
    }
    const name = localName(token.name);
    const open = token.kind === 'open';
    if (name === 'Fallback') { if (open && !token.empty) skipping++; else if (!open) skipping--; continue; }
    if (skipping) continue;
    if (/^(twoCell|oneCell|absolute)Anchor$/.test(name)) {
      if (open) { anchor = { pictures: [], text: '', charts: 0, drawings: 0, hidden: false }; object = 0; }
      else if (anchor) { anchor.text = anchor.text.trim(); yield anchor; anchor = undefined; }
      continue;
    }
    if (!anchor) continue;
    if (name === 'from' || name === 'to') { spot = open ? (anchor[name] = { row: 0, col: 0, dx: 0, dy: 0 }) : undefined; continue; }
    if (spot) { field = open ? name : ''; continue; }
    if (/^(sp|pic|graphicFrame|cxnSp|grpSp)$/.test(name)) {
      if (open) { object++; said = ''; taken = false; }
      else {
        object--;
        if (said.trim()) anchor.text += `${said.trim()}\n`;
        else if (name === 'sp' || name === 'cxnSp') anchor.drawings++;
        said = '';
      }
      continue;
    }
    if (name === 't') words = open && !token.empty;
    else if (name === 'p' && !open) said += '\n';
    else if (!open) continue;
    else if (name === 'br') said += '\n';
    else if (name === 'ext' && !object) anchor.size = { width: Number(attr(token.attrs, 'cx')) / EMU || 0, height: Number(attr(token.attrs, 'cy')) / EMU || 0 };
    else if (name === 'pos' && !object) anchor.from = { row: 0, col: 0, dx: Number(attr(token.attrs, 'x')) / EMU || 0, dy: Number(attr(token.attrs, 'y')) / EMU || 0 };
    else if (name === 'chart') anchor.charts++;
    else if (name === 'cNvPr' && object === 1) anchor.hidden = /^(1|true)$/.test(attr(token.attrs, 'hidden') ?? '');
    else if (name === 'blip' && !taken) {
      const id = /:embed\s*=\s*["']([^"']+)/.exec(token.attrs)?.[1];
      if (id) { anchor.pictures.push(id); taken = true; }
    }
  }
}
