// OpenDocument tables (.ods, .ots) as a Workbook (24.12.2026). LibreOffice stores beside every value the text it showed for it, so
// that text is taken as it stands. Rows and cells that repeat are written once with a number, and the empty end of a sheet
// repeats a million times: every repeat is bounded.
// Owns: content.xml and settings.xml. Never: how a cell looks (ods-styles.ts), or works out a value the file does not have.

import { attr, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import type { Zip } from '../unzip.ts';
import { CannotShow } from '../view-file.ts';
import { builtin, truthWord, type Language } from './language.ts';
import { breather, cutNote, emptyTable, safeLink, SHEET_LIMITS, shows, wideNote, type Cell, type Float, type Row, type Spot, type Table, type Workbook } from './model.ts';
import { numberFormat } from './number-format.ts';
import { lengthOf, readOdsStyles, type OdsStyles } from './ods-styles.ts';
import { notShown, pictureOf } from './pictures.ts';
import { refOf } from './refs.ts';
import { says, tidy } from './tidy.ts';

/** A coloured cell or row without words repeats at most so often: enough for the picture, too little to fill the memory. */
const PLAIN_REPEAT = { cells: 256, rows: 2_000 };

interface View { rows: number; columns: number; grid: boolean }

export async function readOds(zip: Zip, language: Language): Promise<Workbook> {
  const manifest = await zip.text('META-INF/manifest.xml');
  if (manifest?.includes(':encryption-data')) throw new CannotShow('It is protected with a password.');
  const xml = await zip.text('content.xml');
  if (!xml) throw new CannotShow('The file is damaged.');
  const styles = readOdsStyles([await zip.text('styles.xml'), xml]);
  const { views, active } = readSettings(await zip.text('settings.xml'));
  const sheets = sheetsOf(xml).map(({ name, style, from, to }) => {
    let table: Promise<Table> | undefined;
    return { name, hidden: styles.of('table', style)?.hidden ?? false, table: () => (table ??= readTable(zip, xml.slice(from, to), styles, language, views.get(name))) };
  });
  if (!sheets.length) throw new CannotShow('It is not a table.');
  return { sheets, active: Math.max(0, sheets.findIndex((sheet) => sheet.name === active)) };
}

/** Where each sheet stands in the file. What it remembers of other files' sheets is left out. */
function sheetsOf(xml: string): { name: string; style?: string; from: number; to: number }[] {
  const out: { name: string; style?: string; from: number; to: number }[] = [];
  const tag = /<(\/?)table:table(?=[\s>/])/g;
  let depth = 0;
  let start = 0;
  for (let found = tag.exec(xml); found; found = tag.exec(xml)) {
    if (!found[1]) {
      if (xml[xml.indexOf('>', found.index) - 1] !== '/' && depth++ === 0) start = found.index;
      continue;
    }
    if (--depth > 0) continue;
    depth = 0;
    const head = xml.slice(start + 12, xml.indexOf('>', start));
    const name = attr(head, 'table:name') ?? '';
    const style = attr(head, 'table:style-name');
    if (style !== 'ta_extref' && !name.startsWith("'file:")) out.push({ name, style, from: start, to: found.index });
  }
  return out;
}

function readSettings(xml: string | undefined): { views: Map<string, View>; active?: string } {
  const views = new Map<string, View>();
  const found: Record<string, string> = {};
  let sheet: string | undefined;
  let item = '';
  let active: string | undefined;
  for (const token of xmlTokens(xml ?? '')) {
    if (token.kind === 'text') { if (item) found[item] = token.text; if (item === 'ActiveTable') active = token.text; continue; }
    if (token.name === 'config:config-item') item = token.kind === 'open' ? attr(token.attrs, 'config:name') ?? '' : '';
    else if (token.name === 'config:config-item-map-entry') {
      if (token.kind === 'open') { sheet = attr(token.attrs, 'config:name'); if (sheet) for (const key of Object.keys(found)) delete found[key]; }
      else if (sheet !== undefined) {
        // 2: the split was fixed; 1 is a window cut in two, which scrolls
        views.set(sheet, { rows: found.VerticalSplitMode === '2' ? Number(found.VerticalSplitPosition) || 0 : 0, columns: found.HorizontalSplitMode === '2' ? Number(found.HorizontalSplitPosition) || 0 : 0, grid: found.ShowGrid !== 'false' });
        sheet = undefined;
      }
    }
  }
  return { views, active };
}

interface Shape { from: Spot; size?: { width: number; height: number }; to?: Spot; image?: string; object?: boolean; lines: string[] }

const SHAPES = /^draw:(frame|custom-shape|rect|ellipse|circle|line|polyline|polygon|path|connector|measure|control)$/;
const repeatOf = (attrs: string, name: string): number => Math.max(1, Number(attr(attrs, name)) || 1);

async function readTable(zip: Zip, xml: string, styles: OdsStyles, language: Language, view: View | undefined): Promise<Table> {
  const table = emptyTable();
  const breathe = breather();
  if (view) { table.frozen = { rows: view.rows, columns: view.columns }; table.grid = view.grid; }
  const usual: (string | undefined)[] = []; // the style of a column's cells that name none
  const shapes: Shape[] = [];
  let at = 0;
  let col = 0;
  let row: Row | undefined;
  let rowAttrs = '';
  let cellAttrs: string | undefined;
  let covered = false;
  let words: string[] = []; // the cell's paragraphs
  let note: string[] = [];
  let link: string | undefined;
  let into: string[] | undefined;
  let inNote = false;
  let shape: Shape | undefined;
  let nested = -1; // the sheet itself brings it to 0; a table inside a cell is passed over
  let cells = 0;
  let remaining = SHEET_LIMITS.blanks;
  let count = 0;

  const finishCell = () => {
    if (!row || cellAttrs === undefined) return;
    const attrs = cellAttrs;
    const repeat = repeatOf(attrs, 'table:number-columns-repeated');
    const cell = covered ? { col, text: '', kind: 'text' as const } : cellOf(attrs, col, words, language);
    if (!covered && note.length) cell.note = note.join('\n');
    if (!covered && link) cell.link = link;
    const across = Number(attr(attrs, 'table:number-columns-spanned')) || 1;
    const down = Number(attr(attrs, 'table:number-rows-spanned')) || 1;
    if (across * down > 1 && table.merges.length < SHEET_LIMITS.merges) table.merges.push({ row: at, col, rows: down, cols: across });
    const own = attr(attrs, 'table:style-name') ?? attr(rowAttrs, 'table:default-cell-style-name');
    const value = Number(attr(attrs, 'office:value') ?? NaN);
    const content = says(cell);
    const last = col + Math.min(repeat, content ? repeat : PLAIN_REPEAT.cells);
    for (let place = col; place < last; place++) {
      if (place >= SHEET_LIMITS.columns) { if (content && !table.notes.includes(wideNote)) table.notes.push(wideNote); break; }
      if (!content && !remaining) break;
      const name = own ?? usual[place];
      const look = styles.look(name);
      if (!content && !shows(look)) { if (own) break; continue; }
      const ink = Number.isNaN(value) ? undefined : styles.ink(name, value);
      row.cells.push({ ...cell, col: place, ...(look ? { look } : {}), ...(ink && ink !== '#000000' ? { ink } : {}) });
    }
    col += repeat;
    cellAttrs = undefined;
  };

  const finishRow = () => {
    if (!row) return;
    const repeat = repeatOf(rowAttrs, 'table:number-rows-repeated');
    let template = row;
    const texts = row.cells.reduce((sum, cell) => sum + (says(cell) ? 1 : 0), 0);
    if (row.cells.length || row.hidden || row.height) {
      const last = at + Math.min(repeat, texts ? repeat : PLAIN_REPEAT.rows);
      for (let place = at; place < last; place++) {
        const full = place >= SHEET_LIMITS.rows || cells >= SHEET_LIMITS.cells;
        if (full) { if (texts) { table.notes = [...table.notes.filter((line) => !line.startsWith('This sheet is very long')), cutNote(Math.min(place, SHEET_LIMITS.rows))]; cells = SHEET_LIMITS.cells; } break; }
        // A repeated row can have both words and hundreds of coloured blanks. Reuse its trimmed version from then on.
        if (template.cells.length - texts > remaining) {
          let left = remaining;
          template = { ...template, cells: template.cells.filter((cell) => says(cell) || left-- > 0) };
          if (!template.cells.length && !template.hidden && !template.height) break;
        }
        remaining -= template.cells.length - texts;
        table.rows[place] = place === at ? template : { ...template, cells: template.cells.map((cell) => ({ ...cell })) };
        cells += texts;
      }
    }
    at += repeat;
    row = undefined;
  };

  for (const token of xmlTokens(xml)) {
    if ((++count & 4095) === 0) await breathe();
    if (token.kind === 'text') {
      if (into && nested <= 0) { const text = token.text.replace(/[ \t\r\n]+/g, ' '); const place = into.length - 1; into[place] += !into[place] ? text.replace(/^ /, '') : text; }
      continue;
    }
    const { name } = token;
    const open = token.kind === 'open';
    if (name === 'table:table') { if (!open) nested--; else if (!token.empty) nested++; continue; }
    if (nested > 0) continue;
    if (!open) {
      if (name === 'table:table-cell' || name === 'table:covered-table-cell') finishCell();
      else if (name === 'table:table-row') finishRow();
      else if (name === 'office:annotation') { inNote = false; into = undefined; }
      else if (name === 'text:p' || name === 'text:h') into = undefined;
      else if (SHAPES.test(name)) shape = undefined;
      continue;
    }
    const { attrs } = token;
    switch (name) {
      case 'table:table-column': {
        const repeat = repeatOf(attrs, 'table:number-columns-repeated');
        const style = attr(attrs, 'table:default-cell-style-name');
        const look = styles.look(style);
        const width = styles.of('table-column', attr(attrs, 'table:style-name'))?.width;
        const hidden = /^(collapse|filter)$/.test(attr(attrs, 'table:visibility') ?? '');
        const column = { ...(width ? { width: Math.min(1_790, width) } : {}), ...(hidden ? { hidden } : {}), ...(shows(look) ? { look } : {}) };
        const from = table.columns.length;
        for (let place = from; place < Math.min(from + repeat, SHEET_LIMITS.columns); place++) { table.columns[place] = column; usual[place] = style; }
        break;
      }
      case 'table:table-row': {
        rowAttrs = attrs;
        col = 0;
        const style = styles.of('table-row', attr(attrs, 'table:style-name'));
        row = { cells: [], ...(style?.height ? { height: style.height } : {}), ...(style?.fixed ? { fixed: true } : {}), ...(/^(collapse|filter)$/.test(attr(attrs, 'table:visibility') ?? '') ? { hidden: true } : {}) };
        if (token.empty) finishRow();
        break;
      }
      case 'table:table-cell': case 'table:covered-table-cell':
        cellAttrs = attrs; covered = name === 'table:covered-table-cell';
        words = []; note = []; link = undefined; into = undefined; inNote = false; shape = undefined;
        if (token.empty) finishCell();
        break;
      case 'office:annotation': inNote = !token.empty; break;
      case 'text:p': case 'text:h': {
        const lines = inNote ? note : shape ? shape.lines : words;
        lines.push('');
        into = token.empty ? undefined : lines;
        break;
      }
      case 'text:s': if (into) into[into.length - 1] += ' '.repeat(Math.min(200, repeatOf(attrs, 'text:c'))); break;
      case 'text:tab': if (into) into[into.length - 1] += '\t'; break;
      case 'text:line-break': if (into) into[into.length - 1] += '\n'; break;
      case 'text:a': link ??= safeLink(attr(attrs, 'xlink:href')); break;
      case 'draw:image': if (shape) shape.image ??= attr(attrs, 'xlink:href'); break;
      case 'draw:object': case 'draw:object-ole': if (shape) shape.object = true; break;
      default:
        if (SHAPES.test(name) && !inNote && shapes.length < SHEET_LIMITS.floats) {
          const length = (key: string) => lengthOf(attr(attrs, key)) ?? 0;
          const end = attr(attrs, 'table:end-cell-address')?.replace(/^.*\./, '');
          const corner = end ? refOf(end) : undefined;
          // in a cell it is measured from the cell's corner, else from the sheet's
          shape = { from: { row: row ? at : 0, col: row ? col : 0, dx: length('svg:x'), dy: length('svg:y') }, lines: [], ...(attr(attrs, 'svg:width') ? { size: { width: length('svg:width'), height: length('svg:height') } } : corner ? { to: { ...corner, dx: length('table:end-x'), dy: length('table:end-y') } } : {}) };
          shapes.push(shape);
          if (token.empty) shape = undefined;
        }
    }
  }
  await putShapes(zip, table, shapes);
  return tidy(table);
}

/** The cell with the text the file has for it; without one, its value in the plainest form that is right. */
function cellOf(attrs: string, col: number, words: string[], language: Language): Cell {
  const type = attr(attrs, 'office:value-type') ?? '';
  const failed = attr(attrs, 'calcext:value-type') === 'error';
  const kind = failed || type === 'boolean' ? 'flag' : type && type !== 'string' ? 'number' : 'text';
  let text = words.join('\n');
  if (!words.length && type) {
    const plain = (code: string, value: number) => (Number.isFinite(value) ? numberFormat(code, language).number(value).text : '');
    const value = attr(attrs, 'office:value') ?? '';
    const day = attr(attrs, 'office:date-value') ?? '';
    const flag = attr(attrs, 'office:boolean-value');
    const duration = attr(attrs, 'office:time-value');
    const [, hours = 0, minutes = 0, seconds = 0] = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(duration ?? '') ?? [];
    text = type === 'boolean' ? (flag ? truthWord(flag === 'true' || flag === '1', language) : '') : type === 'string' ? attr(attrs, 'office:string-value') ?? ''
      : type === 'date' ? plain(builtin(day.includes('T') ? 22 : 14, language), Date.parse(day.includes('T') ? `${day.replace(/Z$/, '')}Z` : day) / 86_400_000 + 25_569) || day
        : type === 'time' && duration ? plain('[h]:mm:ss', (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) / 86_400)
          : plain(type === 'percentage' ? '0.00%' : 'General', Number(value || NaN));
  }
  const formula = attr(attrs, 'table:formula');
  if (!text && formula) text = formula.replace(/^(of|oooc|msoxl):/, '');
  return { col, text, kind };
}

async function putShapes(zip: Zip, table: Table, shapes: Shape[]): Promise<void> {
  const lost = { chart: 0, drawing: 0, picture: 0 };
  for (const { from, to, size, image, object, lines } of shapes) {
    const place: Float = { from, ...(size ? { size } : to ? { to } : { size: { width: 200, height: 100 } }) };
    const text = lines.join('\n').trim();
    if (text) { table.floats.push({ ...place, text }); continue; }
    // a chart brings a picture of itself along
    const picture = image && !/^[a-z]+:/i.test(image) ? pictureOf(await zip.read(image.replace(/^\.\//, ''))) : undefined;
    if (picture) table.floats.push({ ...place, picture });
    else lost[object ? 'chart' : image ? 'picture' : 'drawing']++;
  }
  for (const [what, count] of Object.entries(lost)) if (count) table.notes.push(notShown(count, what));
}
