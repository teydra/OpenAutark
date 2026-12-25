// Excel's .xlsx and its sisters as a Workbook (24.12.2026): the list of sheets at once, the cells of a sheet when it is looked
// at. A formula shows the result its program stored. One without a result shows the formula itself, never an empty cell - and
// so does a stored 0 in a file that asks to be calculated on opening: the libraries that write such files store a 0 for every
// formula, and a total of 0 would be a lie.
// Owns: xl/workbook.xml, the shared strings and the cells of a sheet. Never: how a cell looks (xlsx-styles.ts), or what lies
// around the cells (xlsx-extras.ts).

import { attr, localName, relationshipId, xmlTokens, type Relationship } from '../../../../shared/files/xml-scan.ts';
import { Zip } from '../unzip.ts';
import { CannotShow } from '../view-file.ts';
import { formatColour } from './colours.ts';
import { builtin, errorWord, truthWord, type Language } from './language.ts';
import { breather, cutNote, emptyTable, safeLink, SHEET_LIMITS, shows, wideNote, type Cell, type Row, type Table, type Workbook } from './model.ts';
import { numberFormat, type NumberFormat } from './number-format.ts';
import { areaOf, refOf } from './refs.ts';
import { keeps, says, tidy } from './tidy.ts';
import { readExtras } from './xlsx-extras.ts';
import { readStyles, themeColours, type Styles } from './xlsx-styles.ts';

/** What all sheets of a file share. */
export interface Shared {
  zip: Zip;
  strings: string[];
  styles: Styles;
  /** A day written as 2026-12-24 rather than a number, with no format of its own. */
  date: NumberFormat;
  dateTime: NumberFormat;
  theme: (string | undefined)[];
  language: Language;
  date1904: boolean;
  /** The file was written without results: it asks to be calculated when it is opened. */
  uncounted: boolean;
}

const truth = (value: string | undefined): boolean => value === '1' || value === 'true';
const partOf = (rels: Relationship[], type: string): string => rels.find((rel) => rel.type.endsWith(`/${type}`))?.target ?? '';

export async function readXlsx(zip: Zip, language: Language): Promise<Workbook> {
  const main = await zip.main('xl/workbook.xml');
  const xml = await zip.text(main);
  if (!xml) throw new CannotShow('The file is damaged.');
  const rels = await zip.rels(main);
  const listed: { name: string; hidden: boolean; rel?: Relationship }[] = [];
  let date1904 = false;
  let uncounted = false;
  let active = 0;
  for (const token of xmlTokens(xml)) {
    if (token.kind !== 'open') continue;
    const name = localName(token.name);
    if (name === 'sheet') {
      const id = relationshipId(token.attrs);
      listed.push({ name: attr(token.attrs, 'name') ?? '', hidden: /hidden/i.test(attr(token.attrs, 'state') ?? ''), rel: rels.find((rel) => rel.id === id) });
    } else if (name === 'workbookPr') date1904 = truth(attr(token.attrs, 'date1904'));
    else if (name === 'workbookView') active = Number(attr(token.attrs, 'activeTab')) || 0;
    else if (name === 'calcPr') uncounted = truth(attr(token.attrs, 'fullCalcOnLoad'));
  }
  if (!listed.length) throw new CannotShow('The file is damaged.');

  let shared: Promise<Shared> | undefined;
  const load = () => (shared ??= (async () => {
    const theme = themeColours(await zip.text(partOf(rels, 'theme')));
    const styles = readStyles(await zip.text(partOf(rels, 'styles')), theme, language, date1904);
    const date = numberFormat(builtin(14, language), language, date1904);
    const dateTime = numberFormat(builtin(22, language), language, date1904);
    return { zip, styles, date, dateTime, theme, language, date1904, uncounted, strings: await readStrings(await zip.text(partOf(rels, 'sharedStrings'))) };
  })());

  return {
    active: listed[active] ? active : 0,
    sheets: listed.map(({ name, hidden, rel }) => {
      let table: Promise<Table> | undefined;
      return { name, hidden, table: () => (table ??= load().then((all) => readSheet(all, rel))) };
    }),
  };
}

/** Line breaks and marks Excel writes as _x000D_; "_x005F_" is the way it writes a real "_x". */
const plain = (text: string): string => (text.includes('_x') ? text.replace(/_x([0-9A-Fa-f]{4})_/g, (_all, code: string) => String.fromCharCode(parseInt(code, 16))) : text).replace(/\r\n?/g, '\n');

async function readStrings(xml: string | undefined): Promise<string[]> {
  const out: string[] = [];
  const breathe = breather();
  let text = '';
  let inText = false;
  let aside = false; // how a Japanese word is read, which stands beside it and is no part of it
  let count = 0;
  for (const token of xmlTokens(xml ?? '')) {
    if ((++count & 4095) === 0) await breathe();
    if (token.kind === 'text') { if (inText && !aside) text += token.text; continue; }
    const name = localName(token.name);
    const open = token.kind === 'open' && !token.empty;
    if (name === 't') inText = open;
    else if (name === 'rPh') aside = open;
    else if (name === 'si') { if (!open) out.push(plain(text)); text = ''; }
  }
  return out;
}

async function readSheet(shared: Shared, rel: Relationship | undefined): Promise<Table> {
  const table = emptyTable();
  if (rel && !rel.type.endsWith('/worksheet')) {
    table.notes.push(rel.type.endsWith('/chartsheet') ? 'This sheet is a chart. Charts are not shown here.' : 'This sheet holds a macro. It is not shown here.');
    return table;
  }
  const xml = rel && await shared.zip.text(rel.target);
  if (!rel || xml === undefined) { table.notes.push('This sheet is missing from the file.'); return table; }
  const { looks } = shared.styles;
  const breathe = breather();
  const links: { ref: string; id?: string }[] = [];
  let row: Row | undefined;
  let at = -1; // the row
  let col = -1;
  let attrs = ''; // of the cell that is open
  let value: string | undefined;
  let formula: string | undefined;
  let inline = '';
  let into: '' | 'v' | 'f' | 't' = '';
  let aside = false;
  let cells = 0;
  let remaining = SHEET_LIMITS.blanks; // only a colour or a line: they may run out, words may not
  let count = 0;
  let full = false;

  const finish = () => {
    if (!row || col < 0) return;
    const style = Number(attr(attrs, 's') ?? 0);
    const cell = cellOf(shared, col, style, attr(attrs, 't') ?? 'n', value, formula, inline);
    if (!keeps(cell)) return;
    const content = says(cell);
    if (!content && !remaining) return;
    if (at >= SHEET_LIMITS.rows || cells >= SHEET_LIMITS.cells) {
      if (content && !full) { full = true; table.notes.push(cutNote(Math.min(at, SHEET_LIMITS.rows))); }
      return;
    }
    if (col >= SHEET_LIMITS.columns) { if (content && !table.notes.includes(wideNote)) table.notes.push(wideNote); return; }
    row.cells.push(cell);
    if (content) cells++;
    else remaining--;
  };

  for (const token of xmlTokens(xml)) {
    if ((++count & 4095) === 0) await breathe();
    if (token.kind === 'text') {
      if (into === 'v') value = (value ?? '') + token.text;
      else if (into === 't') { if (!aside) inline += token.text; }
      else if (into === 'f') formula = (formula ?? '') + token.text;
      continue;
    }
    const name = localName(token.name);
    if (token.kind === 'close') {
      if (name === 'c') { finish(); col = -2 - col; } // the place stays known for a next cell without one
      else if (name === 'rPh') aside = false;
      else if (name === into) into = '';
      continue;
    }
    switch (name) {
      case 'row': {
        const number = Number(attr(token.attrs, 'r'));
        at = number > 0 ? number - 1 : at + 1;
        col = -1;
        const height = Number(attr(token.attrs, 'ht'));
        const look = truth(attr(token.attrs, 'customFormat')) ? looks[Number(attr(token.attrs, 's'))] : undefined;
        row = { cells: [], ...(height > 0 ? { height: (height * 4) / 3 } : {}), ...(truth(attr(token.attrs, 'customHeight')) ? { fixed: true } : {}), ...(truth(attr(token.attrs, 'hidden')) ? { hidden: true } : {}), ...(shows(look) ? { look } : {}) };
        if (at < SHEET_LIMITS.rows) table.rows[at] = row;
        break;
      }
      case 'c': {
        attrs = token.attrs;
        const ref = attr(attrs, 'r');
        col = ref ? refOf(ref).col : (col < -1 ? -2 - col : col) + 1;
        value = undefined; formula = undefined; inline = ''; into = '';
        if (token.empty) { finish(); col = -2 - col; }
        break;
      }
      case 'v': case 't': into = token.empty ? '' : name; break;
      case 'f': formula = ''; into = token.empty ? '' : 'f'; break;
      case 'rPh': aside = !token.empty; break;
      case 'col': {
        const from = Number(attr(token.attrs, 'min')) - 1;
        const to = Math.min(Number(attr(token.attrs, 'max')), SHEET_LIMITS.columns);
        const width = Number(attr(token.attrs, 'width'));
        const look = looks[Number(attr(token.attrs, 'style') ?? -1)];
        const column = { ...(width > 0 ? { width: Math.min(1_790, Math.round(width * 7)) } : {}), ...(truth(attr(token.attrs, 'hidden')) || width === 0 ? { hidden: true } : {}), ...(shows(look) ? { look } : {}) };
        for (let index = Math.max(0, from); index < to; index++) table.columns[index] = column;
        break;
      }
      case 'sheetFormatPr': {
        const height = Number(attr(token.attrs, 'defaultRowHeight'));
        if (height > 0) table.rowHeight = Math.min(200, (height * 4) / 3);
        break;
      }
      case 'sheetView':
        if (/^(0|false)$/.test(attr(token.attrs, 'showGridLines') ?? '')) table.grid = false;
        break;
      case 'pane':
        if (/^frozen/.test(attr(token.attrs, 'state') ?? '')) table.frozen = { rows: Number(attr(token.attrs, 'ySplit')) || 0, columns: Number(attr(token.attrs, 'xSplit')) || 0 };
        break;
      case 'mergeCell': {
        const area = areaOf(attr(token.attrs, 'ref'));
        if (area && table.merges.length < SHEET_LIMITS.merges) table.merges.push(area);
        break;
      }
      case 'hyperlink': {
        const ref = attr(token.attrs, 'ref');
        if (ref && links.length < 50_000) links.push({ ref, id: relationshipId(token.attrs) });
        break;
      }
    }
  }
  await readExtras(shared, rel.target, table, links, remaining);
  return tidy(table);
}

/** A cell with the text a person sees in Excel. */
function cellOf(shared: Shared, col: number, style: number, type: string, value: string | undefined, formula: string | undefined, inline: string): Cell {
  const { language, styles } = shared;
  const look = styles.looks[style];
  const format = styles.formats[style] ?? styles.formats[0];
  const cell: Cell = { col, text: '', kind: 'text', ...(look ? { look } : {}) };
  const words = (text: string) => { const shown = format.words(text); cell.text = shown.text; ink(shown.ink); };
  const ink = (asked: string | number | undefined) => { const own = formatColour(asked); if (own) cell.ink = own; };
  if (formula !== undefined) {
    const link = safeLink(/^HYPERLINK\(\s*"([^"]+)"/i.exec(formula)?.[1]);
    if (link) cell.link = link;
  }
  if (formula !== undefined && !value?.trim() && !inline) cell.text = formulaText(formula);
  else if (type === 's') words(shared.strings[Number(value)] ?? '');
  else if (type === 'inlineStr') words(plain(inline));
  else if (type === 'str') words(plain(value ?? ''));
  else if (type === 'b' && value) { cell.text = truthWord(truth(value.trim()), language); cell.kind = 'flag'; }
  else if (type === 'e' && value) { cell.text = errorWord(value.trim(), language); cell.kind = 'flag'; }
  else if (value?.trim()) {
    const day = type === 'd' ? Date.parse(/[zZ]$|T.*[+-]\d\d:\d\d$/.test(value) ? value : `${value}${value.includes('T') ? 'Z' : ''}`) / 86_400_000 + 25_569 - (shared.date1904 ? 1462 : 0) : Number(value);
    if (!Number.isFinite(day)) cell.text = value;
    else if (formula !== undefined && day === 0 && shared.uncounted) cell.text = formulaText(formula);
    else {
      const use = type === 'd' && !format.moment ? (value.includes('T') ? shared.dateTime : shared.date) : format;
      const shown = use.number(day);
      cell.text = shown.text;
      cell.kind = 'number';
      ink(shown.ink);
    }
  }
  return cell;
}

/** "=SUM(A1:A9)", without the marks Excel puts in front of its newer functions. */
const formulaText = (formula: string): string => `=${formula ? formula.replace(/_xlfn\.|_xlws\.|_xlpm\./g, '') : '…'}`;
