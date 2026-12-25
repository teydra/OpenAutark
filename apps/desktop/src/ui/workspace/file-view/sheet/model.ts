// What a table of a file is, whatever wrote it (24.12.2026): sheets with rows of cells, and each cell already holds the text its
// program shows, so nothing after a reader ever turns a number into words again. The readers (xlsx.ts, ods.ts, csv.ts) fill it,
// SheetView.tsx draws it. A reader for another kind of file fills the same shapes and is named in parse.ts.
// Counting starts at 0 everywhere; sizes are CSS pixels at Excel's 100 %.
// Owns: these shapes, SHEET_LIMITS and the names of columns. Never: a file format's own words, or anything of the page.

/** What one sheet may hold here; what lies beyond is said in Table.notes. `cells` have a text, `blanks` only a colour or a line. */
export const SHEET_LIMITS = { rows: 200_000, columns: 2_000, cells: 1_000_000, blanks: 300_000, merges: 20_000, floats: 200 };

export interface Workbook {
  /** In the file's order, the hidden ones too. */
  sheets: SheetTab[];
  /** The sheet the file was saved on. */
  active: number;
}

export interface SheetTab {
  name: string;
  hidden?: boolean;
  /** Its cells, read when somebody looks at them: a file with forty sheets opens as fast as its first. */
  table(): Promise<Table>;
}

export interface Table {
  /** By their number; an empty row may be missing. Its length is the sheet's last row in use. */
  rows: (Row | undefined)[];
  /** By their number; one the file says nothing about may be missing. */
  columns: (Column | undefined)[];
  /** How many columns are in use. */
  width: number;
  merges: Merge[];
  /** The first rows and columns that stay in place while the rest scrolls. */
  frozen: { rows: number; columns: number };
  /** Thin lines between the cells. */
  grid: boolean;
  /** The height of a row the file says nothing about. */
  rowHeight: number;
  /** Pictures and text boxes that lie over the cells. */
  floats: Float[];
  /** What is not shown here, in plain sentences for the person. */
  notes: string[];
}

export interface Row {
  /** By their column, only those with a text or a look that shows. */
  cells: Cell[];
  height?: number;
  /** The height was set by hand: a longer text stays cut, as in its program. */
  fixed?: boolean;
  hidden?: boolean;
  /** The look of its empty cells. */
  look?: Look;
}

export interface Column {
  width?: number;
  hidden?: boolean;
  /** The look of its empty cells. */
  look?: Look;
}

export interface Cell {
  col: number;
  /** As the program that made the file shows it. */
  text: string;
  /** Where it stands when its look does not say: words left, numbers right, true/false and errors in the middle. */
  kind: 'text' | 'number' | 'flag';
  /** One object for all cells that look the same. */
  look?: Look;
  /** The colour its number format gives this value (a loss in red). */
  ink?: string;
  /** Where a tap leads: http, https, mailto or tel only (safeLink). */
  link?: string;
  /** What somebody noted on the cell. */
  note?: string;
}

/** Colours are always #rrggbb (colour() in colours.ts lets nothing else through). */
export interface Look {
  align?: 'left' | 'center' | 'right';
  /** Without it a text stands at the bottom of its cell. */
  valign?: 'top' | 'middle';
  wrap?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Its text's colour; none for the page's own (also for plain black). */
  ink?: string;
  fill?: string;
  /** Its letters against the file's normal ones: 1.5 for a title half as large again. */
  scale?: number;
  /** Steps to the right (or from the right edge for a text that stands there). */
  indent?: number;
  /** Written upwards or downwards. */
  turn?: 'up' | 'down';
  top?: Line;
  right?: Line;
  bottom?: Line;
  left?: Line;
}

export interface Line { width: 1 | 2 | 3; kind: 'solid' | 'dashed' | 'dotted' | 'double'; color?: string }

/** Cells drawn as one; the first one holds the text. */
export interface Merge { row: number; col: number; rows: number; cols: number }

/** A point on a sheet: so many pixels from a cell's upper left corner. */
export interface Spot { row: number; col: number; dx: number; dy: number }

export interface Float {
  from: Spot;
  /** Its lower right corner, or … */
  to?: Spot;
  /** … its size. */
  size?: { width: number; height: number };
  picture?: Blob;
  text?: string;
}

/** 0 → A, 26 → AA. */
export function columnName(index: number): string {
  let name = '';
  for (let left = index + 1; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
}

/** A link out of a file, if it leads to the web, a mail address or a phone number. */
export function safeLink(target: string | undefined): string | undefined {
  const link = target?.trim();
  return link && /^(https?:\/\/|mailto:|tel:)[^\s]/i.test(link) ? link : undefined;
}

/** Whether an empty cell of this look shows anything. */
export const shows = (look: Look | undefined): boolean => !!look && !!(look.fill || look.top || look.right || look.bottom || look.left);

export const emptyTable = (): Table => ({ rows: [], columns: [], width: 0, merges: [], frozen: { rows: 0, columns: 0 }, grid: true, rowHeight: 20, floats: [], notes: [] });

/** Lets the page breathe while a large file is read: `await` it now and then; it only waits when 25 ms have passed. */
export function breather(): () => Promise<void> | undefined {
  let last = performance.now();
  return () => {
    if (performance.now() - last < 25) return undefined;
    return new Promise((done) => setTimeout(() => { last = performance.now(); done(); }, 0));
  };
}

/** The sentence for a sheet that goes on past the limits; `shown` rows are here. */
export const cutNote = (shown: number): string => `This sheet is very long. Only its first ${shown.toLocaleString('en-US')} rows are shown here.`;
export const wideNote = `This sheet is very wide. Only its first ${SHEET_LIMITS.columns.toLocaleString('en-US')} columns are shown here.`;
