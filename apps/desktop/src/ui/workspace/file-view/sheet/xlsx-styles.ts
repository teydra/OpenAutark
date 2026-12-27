// How the cells of an Excel file look (24.12.2026). A cell names a line of a list ("style 7"), that line names a font, a fill, a
// border and a number format in four more lists, and a colour in those may stand in the theme. All of it is put together once
// per line, so a sheet of a million cells shares a few dozen Look objects.
// Owns: xl/styles.xml and the colours of xl/theme. Never: a cell or a sheet (xlsx.ts), or what a format code means
// (number-format.ts).

import { attr, localName, xmlTokens } from '../../../../shared/files/xml-scan.ts';
import { colour, oldColour, tinted } from './colours.ts';
import { builtin, type Language } from './language.ts';
import type { Line, Look } from './model.ts';
import { numberFormat, type NumberFormat } from './number-format.ts';

export interface Styles {
  /** By a cell's style number. */
  looks: (Look | undefined)[];
  formats: NumberFormat[];
  /** The colour a tag names by its rgb, theme, tint or indexed. */
  colourOf(attrs: string): string | undefined;
  /** The file's normal letters in points. */
  size: number;
}

const STYLES_MAX = 70_000;

/** The twelve colours of a theme in the order a cell counts them: light and dark change places at the front. */
export function themeColours(xml: string | undefined): (string | undefined)[] {
  const named: Record<string, string | undefined> = {};
  let within = '';
  let inScheme = false;
  for (const token of xmlTokens(xml ?? '')) {
    if (token.kind === 'text') continue;
    const name = localName(token.name);
    if (name === 'clrScheme') { if (token.kind === 'close') break; inScheme = true; continue; }
    if (!inScheme || token.kind !== 'open') continue;
    if (name === 'srgbClr') named[within] ??= colour(attr(token.attrs, 'val'));
    else if (name === 'sysClr') named[within] ??= colour(attr(token.attrs, 'lastClr'));
    else within = name;
  }
  return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((name) => named[name]);
}

interface Font { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; ink?: string; size?: number }
type Border = Pick<Look, 'top' | 'right' | 'bottom' | 'left'>;

const LINES: Record<string, Line> = {
  hair: { width: 1, kind: 'dotted' }, dotted: { width: 1, kind: 'dotted' }, dashed: { width: 1, kind: 'dashed' }, dashDot: { width: 1, kind: 'dashed' }, dashDotDot: { width: 1, kind: 'dashed' },
  thin: { width: 1, kind: 'solid' }, medium: { width: 2, kind: 'solid' }, mediumDashed: { width: 2, kind: 'dashed' }, mediumDashDot: { width: 2, kind: 'dashed' }, mediumDashDotDot: { width: 2, kind: 'dashed' },
  slantDashDot: { width: 2, kind: 'dashed' }, thick: { width: 3, kind: 'solid' }, double: { width: 3, kind: 'double' },
};

const on = (attrs: string): boolean => !/^(0|false|none)$/.test(attr(attrs, 'val') ?? '1');

export function readStyles(xml: string | undefined, theme: (string | undefined)[], language: Language, date1904: boolean): Styles {
  const codes = new Map<number, string>();
  const fonts: Font[] = [];
  const fills: (string | undefined)[] = [];
  const borders: Border[] = [];
  const cells: { font: number; fill: number; border: number; format: number; align?: string }[] = [];
  const palette: (string | undefined)[] = [];
  const colourOf = (attrs: string): string | undefined => {
    const own = colour(attr(attrs, 'rgb'));
    const place = attr(attrs, 'theme');
    const old = attr(attrs, 'indexed');
    const base = own ?? (place !== undefined ? theme[Number(place)] : old !== undefined ? oldColour(Number(old), palette) : undefined);
    return base && tinted(base, Number(attr(attrs, 'tint') ?? 0));
  };

  // the palette stands at the end of the part and is used from its start
  const at = xml?.indexOf('<indexedColors') ?? -1;
  if (xml && at >= 0) for (const token of xmlTokens(xml.slice(at, xml.indexOf('</indexedColors', at)))) if (token.kind === 'open' && localName(token.name) === 'rgbColor' && palette.length < 64) palette.push(colour(attr(token.attrs, 'rgb')));

  let list = '';
  let side: 'top' | 'right' | 'bottom' | 'left' | undefined;
  let line: Line | undefined;
  let pattern = '';
  for (const token of xmlTokens(xml ?? '')) {
    if (token.kind === 'text') continue;
    const name = localName(token.name);
    if (token.kind === 'close') { if (name === list) list = ''; continue; }
    const { attrs } = token;
    if (name === 'numFmt') {
      const code = attr(attrs, 'formatCode');
      // a list inside dxfs has numbers of its own
      if (list !== 'dxfs' && code !== undefined && codes.size < STYLES_MAX) codes.set(Number(attr(attrs, 'numFmtId')), code);
      continue;
    }
    if (!token.empty && /^(fonts|fills|borders|cellXfs|cellStyleXfs|dxfs)$/.test(name)) { list = name; continue; }
    if (list === 'fonts' && fonts.length <= STYLES_MAX) {
      if (name === 'font') { fonts.push({}); continue; }
      const font = fonts[fonts.length - 1];
      if (!font) continue;
      if (name === 'b') font.bold = on(attrs);
      else if (name === 'i') font.italic = on(attrs);
      else if (name === 'u') font.underline = on(attrs);
      else if (name === 'strike') font.strike = on(attrs);
      else if (name === 'sz') font.size = Number(attr(attrs, 'val')) || undefined;
      else if (name === 'color') font.ink = colourOf(attrs);
    } else if (list === 'fills' && fills.length <= STYLES_MAX) {
      if (name === 'fill') { fills.push(undefined); pattern = ''; }
      else if (name === 'patternFill') pattern = attr(attrs, 'patternType') ?? '';
      else if (name === 'fgColor' && pattern && pattern !== 'none') fills[fills.length - 1] = colourOf(attrs);
      else if (name === 'bgColor' && /^(gray|light)/.test(pattern)) fills[fills.length - 1] = colourOf(attrs); // a fine pattern reads as its ground
      else if (name === 'color') fills[fills.length - 1] ??= colourOf(attrs); // the first colour of a gradient
    } else if (list === 'borders' && borders.length <= STYLES_MAX) {
      if (name === 'border') { borders.push({}); side = undefined; }
      else if (name === 'color') { if (line) { const own = colourOf(attrs); if (own) line.color = own; } }
      else {
        side = name === 'start' ? 'left' : name === 'end' ? 'right' : name === 'top' || name === 'right' || name === 'bottom' || name === 'left' ? name : undefined;
        const kind = LINES[attr(attrs, 'style') ?? ''];
        line = side && kind ? { ...kind } : undefined;
        if (side && line && borders.length) borders[borders.length - 1][side] = line;
      }
    } else if (list === 'cellXfs' && cells.length <= STYLES_MAX) {
      if (name === 'xf') cells.push({ font: Number(attr(attrs, 'fontId') ?? 0), fill: Number(attr(attrs, 'fillId') ?? 0), border: Number(attr(attrs, 'borderId') ?? 0), format: Number(attr(attrs, 'numFmtId') ?? 0) });
      else if (name === 'alignment' && cells.length) cells[cells.length - 1].align = attrs;
    }
  }

  const size = fonts[0]?.size ?? 11;
  const made = new Map<number, NumberFormat>();
  const formatOf = (id: number): NumberFormat => {
    let format = made.get(id);
    if (!format) { format = numberFormat(codes.get(id) ?? builtin(id, language), language, date1904); made.set(id, format); }
    return format;
  };
  if (!cells.length) cells.push({ font: 0, fill: 0, border: 0, format: 0 });
  return {
    looks: cells.map((cell) => lookOf(fonts[cell.font] ?? {}, fills[cell.fill], borders[cell.border] ?? {}, cell.align ?? '', size)),
    formats: cells.map((cell) => formatOf(cell.format)),
    colourOf, size,
  };
}

function lookOf(font: Font, fill: string | undefined, border: Border, align: string, size: number): Look | undefined {
  const look: Look = { ...border };
  if (font.bold) look.bold = true;
  if (font.italic) look.italic = true;
  if (font.underline) look.underline = true;
  if (font.strike) look.strike = true;
  if (font.ink && font.ink !== '#000000') look.ink = font.ink;
  if (font.size && font.size !== size) look.scale = Math.min(6, Math.max(0.6, font.size / size));
  if (fill) look.fill = fill;
  if (align) {
    const across = attr(align, 'horizontal');
    if (across === 'left' || across === 'right') look.align = across;
    else if (across === 'center' || across === 'centerContinuous' || across === 'distributed') look.align = 'center';
    const down = attr(align, 'vertical');
    if (down === 'top' || down === 'justify') look.valign = 'top';
    else if (down === 'center' || down === 'distributed') look.valign = 'middle';
    if (/^(1|true)$/.test(attr(align, 'wrapText') ?? '')) look.wrap = true;
    const indent = Number(attr(align, 'indent'));
    if (indent > 0) look.indent = Math.min(15, indent);
    const turn = Number(attr(align, 'textRotation'));
    if (turn > 45 && turn <= 90) look.turn = 'up';
    else if (turn > 135 && turn <= 180) look.turn = 'down';
  }
  return Object.keys(look).length ? look : undefined;
}
