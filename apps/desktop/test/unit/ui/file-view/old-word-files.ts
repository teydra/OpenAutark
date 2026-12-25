// Old Word files with tables, forms and symbols, built letter by letter after Microsoft's description (MS-DOC) and compared with files
// real Word saved. Each paragraph and each run carries its own list of properties, as `entry` writes them.
// Owns: writing such a file. Never: a word, a name or a number out of a real document.

import { packed } from '../../../../src/ui/workspace/file-view/old-office/attached.ts';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { blank, folder, join, num, wide, word } from './old-office-files.ts';

/** Letters without or with properties of their own. */
export type Run = string | [text: string, ...list: Bytes[]];
/** A paragraph: its last letter is its mark (\r, or \x07 at the end of a cell or a row). */
export interface Line { runs: Run[]; list?: Bytes[]; /** Place in the style sheet. */ style?: number; /** The page that says how it stands is damaged. */ lost?: boolean }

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

/** A footnote or an endnote: where its mark stands in the text, whether Word counts it, and its own words. */
export interface NoteOf { at: number; counted: boolean; line: Line }
/** A section: where it ends, and what it says about itself. */
export interface SectionOf { end: number; list: Bytes[] }
/** Letters kept in a piece of their own. `beside`: an edit of all of them, as one short entry or as a list. `from`: which of the letters
 *  stored it begins with, where they are read in another order. */
export interface PieceOf { letters: number; beside: number | Bytes[]; from?: number }

export interface Extras {
  /** Styles and lists, as old-word-list-files.ts writes them; the levels stand behind the patterns, outside their length. */
  styles?: Bytes;
  patterns?: Bytes;
  levels?: Bytes;
  lists?: Bytes;
  notes?: NoteOf[];
  ends?: NoteOf[];
  sections?: SectionOf[];
  /** The settings of the whole document. */
  settings?: Bytes;
  /** That of a Word later than 97, which writes itself behind the places of the tables. */
  version?: number;
  /** The first pieces; what they leave of the text stands in one more. */
  pieces?: PieceOf[];
}

const lengthOf = (some: Line[]): number => some.flatMap((line) => line.runs).reduce((sum, run) => sum + (typeof run === 'string' ? run : run[0]).length, 0);

/** The words of notes, and a paragraph that closes them. */
const told = (notes: NoteOf[]): Line[] => (notes.length ? [...notes.map((one) => one.line), says('\r')] : []);
/** Where the marks of notes stand in a text of that length, and where the words of each begin. */
const marksOf = (notes: NoteOf[], length: number): Bytes => join(...(notes.length ? [...notes.map((one) => num(one.at)), num(length), ...notes.map((one) => word(one.counted ? 1 : 0))] : []));
const cutsOf = (notes: NoteOf[]): Bytes => join(...(notes.length ? [num(0), ...told(notes).map((_, i, all) => num(lengthOf(all.slice(0, i + 1))))] : []));

/** Which bytes hold the letters of each piece, with the edits beside them: a list stands in front, and its piece says which. */
function pieceTable(length: number, start: number, some: PieceOf[]): Bytes {
  const all = [...some, { letters: length - some.reduce((sum, one) => sum + one.letters, 0), beside: 0 }];
  const lists: Bytes[] = [];
  const cuts = [0];
  const says = all.map(({ letters, beside, from }) => {
    const at = cuts.at(-1)!;
    cuts.push(at + letters);
    return join(word(0), num(start + 2 * (from ?? at)), word(typeof beside === 'number' ? beside : 2 * (lists.push(join(...beside)) - 1) + 1));
  });
  const table = join(...cuts.map(num), ...says);
  return join(...lists.map((list) => join(Uint8Array.of(1), word(list.length), list)), Uint8Array.of(2), num(table.length), table);
}

export function wordFile(page: Line[], store?: { bytes: Bytes }, extras: Extras = {}): Bytes {
  const { notes = [], ends = [], sections = [] } = extras;
  const lines = [...page, ...told(notes), ...told(ends)];
  const own = lengthOf(page);
  const runs = lines.flatMap((line) => line.runs.map((run) => (typeof run === 'string' ? { text: run, list: blank(0) } : { text: run[0], list: join(...run.slice(1) as Bytes[]) })));
  const text = runs.map((run) => run.text).join('');
  const pages: Bytes[] = [];
  const START = 2048;
  const first = START / 512 + Math.ceil(text.length / 256);
  // each paragraph and each run gets a page of its own
  const stretches = (all: { length: number; list: Bytes; style?: number; lost?: boolean }[], entryAt: (list: Bytes, style?: number) => Bytes): Bytes => {
    const ends = [START];
    const numbers: number[] = [];
    for (const { length, list, style, lost } of all) {
      const page = blank(512);
      page.set(join(num(ends.at(-1)!), num(ends.at(-1)! + 2 * length), Uint8Array.of(list.length || style ? 20 : 0)));
      page.set(entryAt(list, style), 40);
      page[511] = lost ? 200 : 1;
      ends.push(ends.at(-1)! + 2 * length);
      numbers.push(first + pages.length);
      pages.push(page);
    }
    return join(...ends.map(num), ...numbers.map(num));
  };
  const looks = stretches(runs.map((run) => ({ length: run.text.length, list: run.list })), (list) => join(Uint8Array.of(list.length), list));
  const paras = stretches(lines.map((line) => ({ length: lengthOf([line]), list: join(...line.list ?? []), style: line.style, lost: line.lost })),
    (list, style = 0) => join(Uint8Array.of(0, Math.ceil((2 + list.length) / 2)), word(style), list));
  const main = blank(first * 512);
  main.set(join(word(0xa5ec), word(0xc1)));
  main.set(word(0x200), 10);
  main.set(join(num(own), num(lengthOf(told(notes)))), 76);
  main.set(num(lengthOf(told(ends))), 96);
  if (extras.version) {
    main.set(word(0xa4), 152);
    main.set(join(word(2), word(extras.version)), 154 + 8 * 0xa4);
  }
  main.set(wide(text), START);
  // what the sections say stands behind everything else in the same stream
  const lists = sections.map(({ list }) => { const body = join(...list); return join(word(body.length), body); });
  const behindAll = main.length + 512 * pages.length;
  const places = sections.map((_, i) => join(word(0), num(behindAll + join(...lists.slice(0, i)).length), blank(6)));
  let table = blank(0);
  const none = blank(0);
  for (const [index, part, behind = none] of [
    [33, pieceTable(text.length, START, extras.pieces ?? [])], [12, looks], [13, paras], [15, fontList],
    [2, marksOf(notes, own)], [3, cutsOf(notes)], [46, marksOf(ends, own)], [47, cutsOf(ends)],
    [6, sections.length ? join(num(0), ...sections.map((one) => num(one.end)), ...places) : none], [31, extras.settings ?? none],
    [1, extras.styles ?? none], [74, extras.lists ?? none], [73, extras.patterns ?? none, extras.levels],
  ] as const) {
    main.set(join(num(table.length), num(part.length)), 154 + 8 * index);
    table = join(table, part, behind);
  }
  return packed(folder({ WordDocument: join(main, ...pages, ...lists), '1Table': table, ...(store ? { Data: store.bytes } : {}) }));
}