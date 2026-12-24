// Old Word files with tables, forms and symbols, built letter by letter after Microsoft's description (MS-DOC) and compared with files
// real Word saved. Each paragraph and each run carries its own list of properties, as `entry` writes them.
// Owns: writing such a file. Never: a word, a name or a number out of a real document.

import { packed } from '../../../../src/ui/workspace/file-view/old-office/attached.ts';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { blank, folder, join, num, wide, word } from './old-office-files.ts';

/** Letters without or with properties of their own. */
export type Run = string | [text: string, ...list: Bytes[]];
/** A paragraph: its last letter is its mark (\r, or \x07 at the end of a cell or a row). */
export interface Line { runs: Run[]; list?: Bytes[]; /** Place in the style sheet. */ style?: number }

/** One property: its code and its value. */
export const entry = (code: number, ...value: (number | Bytes)[]): Bytes => join(word(code), ...value.map((one) => (typeof one === 'number' ? Uint8Array.of(one) : one)));

const IN = entry(0x2416, 1);
const ENDS_ROW = entry(0x2417, 1);
/** What makes a mark the end of a row. A list in the Data stream says it too, because a program that reads that list skips the rest. */
export const ROW_MARK: Bytes[] = [IN, ENDS_ROW];
const deep = (depth: number) => entry(0x6649, num(depth));

/** All cells of a row between these edges (1/20 point). `kinds`: 1 belongs to the cell before; 0x60 goes on below; 0x20 goes on from above. */
export function cells(edges: number[], kinds: Record<number, number> = {}): Bytes {
  const body = join(Uint8Array.of(edges.length - 1), ...edges.map(word), ...edges.slice(1).map((_, i) => join(word(kinds[i] ?? 0), blank(18))));
  return entry(0xd608, word(body.length + 1), body);
}

/** A row: a cell for each text, then the mark that ends it with what it says about itself. */
export const row = (words: (string | Run[])[], ...list: Bytes[]): Line[] => [
  ...words.map((one): Line => ({ runs: typeof one === 'string' ? [`${one}\x07`] : [...one, '\x07'], list: [IN] })),
  { runs: ['\x07'], list: [...list, ...ROW_MARK] },
];

/** The same for a table inside a cell: its marks are ordinary paragraphs. */
export const innerRow = (words: string[], ...list: Bytes[]): Line[] => [
  ...words.map((one): Line => ({ runs: [`${one}\r`], list: [IN, deep(2), entry(0x244b, 1)] })),
  { runs: ['\r'], list: [IN, deep(2), entry(0x244b, 1), ...list, entry(0x244c, 1)] },
];

export const says = (text: string): Line => ({ runs: [text] });

/** What the Data stream holds, and where each piece stands in it. */
export class Store {
  bytes: Bytes = blank(16);
  private keep(piece: Bytes): number { const at = this.bytes.length; this.bytes = join(this.bytes, piece); return at; }
  /** A long list of properties, and the entry that leads there. */
  list(code: number, ...list: Bytes[]): Bytes { const body = join(...list); return entry(code, num(this.keep(join(word(body.length), body)))); }
  /** A box or a choice of a form as a field. `set` 25: nobody touched it, so `start` holds. */
  form(set: number, start = 0, choices?: string[]): Run[] {
    const text = (some: string) => join(word(some.length), wide(some), word(0));
    const list = choices && join(word(0xffff), word(choices.length), word(0), ...choices.map((one) => join(word(one.length), wide(one))));
    const body = join(num(0xffffffff), word((choices ? 2 : 1) + (set << 2)), word(0), word(20), text('Field1'), word(start), text(''), text('Help'), text(''), text(''), text(''), list ?? blank(0));
    const at = this.keep(join(num(0x44 + body.length), word(0x44), blank(62), body));
    return [`\x13 FORM${choices ? 'DROPDOWN' : 'CHECKBOX'} `, ['\x01', entry(0x6a03, num(at)), entry(0x0855, 1)], '\x14\x15'];
  }
}

const FONTS = ['Times New Roman', 'Wingdings', 'Symbol', 'Odd Signs', 'Marlett', 'SymbolMT'];
const fontList = join(word(FONTS.length), word(0), ...FONTS.map((name, i) => { const body = join(blank(3), Uint8Array.of(i ? 2 : 0), blank(35), wide(`${name}\0`)); return join(Uint8Array.of(body.length), body); }));
/** A symbol put in by hand: the text only holds a "(". `font`: place in FONTS. `marked`: false as from programs that do not say it is a sign. */
export const symbol = (font: number, code: number, marked = true): Run => ['(', entry(0x6a09, word(font), word(code)), ...(marked ? [entry(0x0855, 1)] : [])];
/** Letters typed in that font. */
export const inFont = (font: number, text: string): Run => [text, entry(0x4a4f, word(font)), entry(0x4a51, word(font))];

/** A footnote: where its mark stands in the text, whether Word counts it, and its own words. */
export interface NoteOf { at: number; counted: boolean; line: Line }

/** `tables`: styles and lists, as old-word-list-files.ts writes them; the levels stand behind the patterns, outside their length. */
export function wordFile(page: Line[], store?: { bytes: Bytes }, tables: { styles?: Bytes; patterns?: Bytes; levels?: Bytes; lists?: Bytes; notes?: NoteOf[] } = {}): Bytes {
  const { notes = [] } = tables;
  const lines = notes.length ? [...page, ...notes.map((one) => one.line), says('\r')] : page;
  const lengthOf = (some: Line[]) => some.flatMap((line) => line.runs).reduce((sum, run) => sum + (typeof run === 'string' ? run : run[0]).length, 0);
  const own = lengthOf(page);
  const cuts = [0, ...notes.map((_, i) => lengthOf(lines.slice(page.length, page.length + i + 1))), lengthOf(lines) - own];
  const runs = lines.flatMap((line) => line.runs.map((run) => (typeof run === 'string' ? { text: run, list: blank(0) } : { text: run[0], list: join(...run.slice(1) as Bytes[]) })));
  const text = runs.map((run) => run.text).join('');
  const pages: Bytes[] = [];
  const START = 2048;
  const first = START / 512 + Math.ceil(text.length / 256);
  // each paragraph and each run gets a page of its own
  const stretches = (all: { length: number; list: Bytes; style?: number }[], entryAt: (list: Bytes, style?: number) => Bytes): Bytes => {
    const ends = [START];
    const numbers: number[] = [];
    for (const { length, list, style } of all) {
      const page = blank(512);
      page.set(join(num(ends.at(-1)!), num(ends.at(-1)! + 2 * length), Uint8Array.of(list.length || style ? 20 : 0)));
      page.set(entryAt(list, style), 40);
      page[511] = 1;
      ends.push(ends.at(-1)! + 2 * length);
      numbers.push(first + pages.length);
      pages.push(page);
    }
    return join(...ends.map(num), ...numbers.map(num));
  };
  const looks = stretches(runs.map((run) => ({ length: run.text.length, list: run.list })), (list) => join(Uint8Array.of(list.length), list));
  const paras = stretches(lines.map((line) => ({ length: lengthOf([line]), list: join(...line.list ?? []), style: line.style })),
    (list, style = 0) => join(Uint8Array.of(0, Math.ceil((2 + list.length) / 2)), word(style), list));
  const piece = join(num(0), num(text.length), word(0), num(START), word(0));
  const main = blank(first * 512);
  main.set(join(word(0xa5ec), word(0xc1)));
  main.set(word(0x200), 10);
  main.set(join(num(own), num(text.length - own)), 76);
  main.set(wide(text), START);
  let table = blank(0);
  const none = blank(0);
  for (const [index, part, behind = none] of [
    [33, join(Uint8Array.of(2), num(piece.length), piece)], [12, looks], [13, paras], [15, fontList],
    [2, notes.length ? join(...notes.map((one) => num(one.at)), num(own), ...notes.map((one) => word(one.counted ? 1 : 0))) : none], [3, notes.length ? join(...cuts.map(num)) : none],
    [1, tables.styles ?? none], [74, tables.lists ?? none], [73, tables.patterns ?? none, tables.levels],
  ] as const) {
    main.set(join(num(table.length), num(part.length)), 154 + 8 * index);
    table = join(table, part, behind);
  }
  return packed(folder({ WordDocument: join(main, ...pages), '1Table': table, ...(store ? { Data: store.bytes } : {}) }));
}