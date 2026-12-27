// An old Excel file has a book of names, strings and formats, then a stream per sheet. Only the sheet in
// front of the reader becomes a grid; it shares date and number drawing with the newer file types.
// Owns: BIFF5/8 book globals, styles and sheet tabs. Never: recalculates a formula or runs a macro.

import { formatColour, oldColour } from '../sheet/colours.ts';
import { builtin, languageOf, type Language } from '../sheet/language.ts';
import { breather, type Look, type Workbook } from '../sheet/model.ts';
import { numberFormat, type NumberFormat } from '../sheet/number-format.ts';
import { alphabet, check, large, u16, u32, type Bytes } from './binary.ts';
import { Records } from './biff.ts';
import { sheet } from './xls-sheet.ts';

export interface Formats {
  language: Language;
  old?: TextDecoder;
  strings: string[];
  style(index: number): Look | undefined;
  number(value: number, index: number): { text: string; ink?: string };
}

function formats(language: Language, old: TextDecoder | undefined, strings: string[], fonts: Bytes[], styles: Bytes[], palette: string[], codes: Map<number, string>, calendar: boolean): Formats {
  const values = new Map<number, NumberFormat>();
  const looks = new Map<number, Look | undefined>();
  return {
    language, old, strings,
    number(value, index) {
      const id = styles[index] ? u16(styles[index], 2) : 0;
      let show = values.get(id);
      if (!show) {
        show = numberFormat(codes.get(id) ?? builtin(id, language), language, calendar);
        values.set(id, show);
      }
      const { text, ink } = show.number(value);
      return ink === undefined ? { text } : { text, ink: formatColour(ink) };
    },
    style(index) {
      const xf = styles[index];
      if (!xf) return undefined;
      if (looks.has(index)) return looks.get(index);
      const look: Look = {};
      const font = fonts[u16(xf, 0)];
      if (font?.length >= 11) {
        const flags = u16(font, 2);
        if (u16(font, 6) >= 600) look.bold = true;
        if (flags & 2) look.italic = true;
        if (flags & 8) look.strike = true;
        if (font[10]) look.underline = true;
        const ink = oldColour(u16(font, 4), palette);
        if (ink) look.ink = ink;
      }
      if (!old && xf.length >= 20 && xf[17] >> 2) look.fill = oldColour(xf[18] & 127, palette);
      const align = xf[6] & 7;
      if (align === 1 || align === 2 || align === 3) look.align = align === 1 ? 'left' : align === 2 ? 'center' : 'right';
      if (xf[6] & 8) look.wrap = true;
      const result = Object.keys(look).length ? look : undefined;
      looks.set(index, result);
      return result;
    },
  };
}

export async function readXls(file: Bytes, tag = navigator.language): Promise<Workbook> {
  const r = new Records(file, 0);
  check(r.next() === 0x809);
  const old = u16(r.data, 0) < 0x600;
  let decoder = old ? new TextDecoder('windows-1252') : undefined;
  let calendar = false;
  let active = 0;
  let strings: string[] = [];
  const fonts: Bytes[] = [];
  const styles: Bytes[] = [];
  const palette: string[] = [];
  const codes = new Map<number, string>();
  const tabs: { name: string; hidden: boolean; at: number; index: number }[] = [];
  const pause = breather();
  let total = 0;
  let skipped = false;
  for (let count = 0; r.next() !== 10; count++) {
    if (!(count % 1024)) await pause();
    const d = r.data;
    if (r.type === 0x42 && old) decoder = new TextDecoder(alphabet(u16(d, 0)));
    if (r.type === 0x22) calendar = !!u16(d, 0);
    if (r.type === 0x3d) active = u16(d, 10);
    if (r.type === 0xfc) strings = await r.shared(pause);
    if (r.type === 0x85) {
      if (++total > 2000) large();
      if (d[5] !== 0) { skipped = true; continue; }
      const at = u32(d, 0);
      tabs.push({ at, name: r.text(6, decoder, true), hidden: !!(d[4] & 3), index: total - 1 });
    }
    if (r.type === 0x41e) {
      if (codes.size >= 4096) large();
      codes.set(u16(d, 0), r.text(2, decoder, old));
    }
    if (r.type === 0x31) {
      if (fonts.length >= 4096) large();
      if (fonts.length === 4) fonts.length++; // index four is reserved
      fonts.push(d);
    }
    if (r.type === 0xe0) {
      if (styles.length >= 8192) large();
      styles.push(d);
    }
    if (r.type === 0x92) {
      for (let i = 0; i < Math.min(u16(d, 0), 56); i++) {
        const rgb = d.subarray(2 + i * 4, 5 + i * 4);
        if (rgb.length === 3) palette[8 + i] = '#' + Array.from(rgb, (v) => v.toString(16).padStart(2, '0')).join('');
      }
    }
  }
  check(tabs.length);
  const book = formats(languageOf(tag), decoder, strings, fonts, styles, palette, codes, calendar);
  const sheets = tabs.map(({ name, hidden, at }) => ({ name, hidden, table: () => sheet(file, at, book, skipped) }));
  const shown = tabs.findIndex((tab) => tab.index === active && !tab.hidden);
  return { sheets, active: shown >= 0 ? shown : Math.max(0, sheets.findIndex((tab) => !tab.hidden)) };
}
