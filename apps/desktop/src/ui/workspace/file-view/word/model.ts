// What a document of flowing text is, whatever program wrote it (24.12.2026): blocks one under the other – paragraphs, tables, boxes –
// and in a paragraph runs of text, line breaks, pictures and marks of notes. Every reader (parse.ts) turns its format into this, and
// WordView draws only this. It holds the finished look: styles, themes, list counters and tracked changes are worked out by the
// reader, so a run says "bold, 14 points, #1f3864" and a list paragraph says "2.1". Lengths are points (1/72 inch), as in all of
// these formats. An absent value means "as usual": the text's own size, black on white, aligned to the start.
// Owns: these types, their limits, and the small helpers every reader needs. Never: knows a file format or a page's CSS.

/** Past these a reader stops and sets `cut`, or lets the rest flow into its parent; WordView says so in one line. */
export const WORD_LIMITS = { blocks: 40_000, cells: 120_000, columns: 64, nesting: 12, notes: 5_000 };

export type Align = 'start' | 'center' | 'end' | 'justify';

export interface Look {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** '#rrggbb'; absent: black, or white on a dark ground. */
  colour?: string;
  /** The colour behind the text (a marker pen, shading). */
  ground?: string;
  /** Points. */
  size?: number;
  /** The font's name as the file has it; the view uses it only when the device has it. */
  font?: string;
  raise?: 'super' | 'sub';
  caps?: 'all' | 'small';
}

export interface Picture {
  /** Absent: a picture no browser can draw (EMF, WMF) or one that is missing. The view leaves a small quiet place. */
  blob?: Blob;
  width?: number;
  height?: number;
  alt?: string;
  /** Shares of the picture hidden at each side (0 … 1). */
  crop?: { left: number; top: number; right: number; bottom: number };
  round?: boolean;
  /** Text flows beside it. Absent: it stands in the line like a letter. */
  side?: 'left' | 'right';
}

export type Inline =
  /** `text` may hold tabs. `link`: see safeLink. */
  | { kind: 'text'; text: string; look: Look; link?: string }
  | { kind: 'break' }
  /** What follows stands at the far side of the line: the page number in a table of contents, the right part of a letterhead. */
  | { kind: 'gap' }
  | { kind: 'picture'; picture: Picture; link?: string }
  /** The mark of a note; `note` is its place in FlowDocument.notes. */
  | { kind: 'note'; note: number }
  /** A place links inside the document lead to (link '#name'). */
  | { kind: 'spot'; name: string };

export interface Line { width: number; colour: string; style: 'solid' | 'dashed' | 'dotted' | 'double' }
export interface Edges { top?: Line; right?: Line; bottom?: Line; left?: Line }

export interface Paragraph {
  kind: 'paragraph';
  inlines: Inline[];
  /** 1 … 9 for a heading, 1 also for a title. Its look stands in the runs all the same. */
  level?: number;
  align?: Align;
  /** Written from right to left. */
  rtl?: boolean;
  /** The finished mark of a list ("2.1", "b)", "•"), with its look where it has its own. */
  mark?: { text: string; look: Look };
  /** From the start edge to the text's second line, and from there to its first (negative: it hangs out, as with a list's mark). */
  indent?: number;
  first?: number;
  indentEnd?: number;
  before?: number;
  after?: number;
  /** Line height as a factor of the text's size (1 = single). */
  lines?: number;
  ground?: string;
  edges?: Edges;
}

export interface Cell {
  blocks: Block[];
  /** Columns and rows it takes; 1 or more. */
  across: number;
  down: number;
  ground?: string;
  edges?: Edges;
  stand?: 'middle' | 'bottom';
}

export interface Row { cells: Cell[]; header?: boolean }

export interface Table {
  kind: 'table';
  rows: Row[];
  /** Width of each column in points; empty when the file does not say. */
  widths: number[];
  align?: Align;
  rtl?: boolean;
}

/** Text that stands in a frame of its own: a text box, a shape with words. */
export interface Box { kind: 'box'; blocks: Block[]; width?: number; ground?: string; edge?: Line; side?: 'left' | 'right' }

/** `page`: the writer began a new page here. */
export type Block = Paragraph | Table | Box | { kind: 'page' };

export interface Note { kind: 'foot' | 'end' | 'comment'; mark: string; blocks: Block[] }

export interface FlowDocument {
  blocks: Block[];
  /** On the first page, above and below the text. */
  header: Block[];
  footer: Block[];
  /** Headers and footers only other pages carry, each once. */
  elsewhere: Block[];
  notes: Note[];
  /** Width of the text on the paper in points. */
  width?: number;
  /** The document was longer than WORD_LIMITS allow: this is its beginning. */
  cut?: boolean;
  /** Whole sentences about what the file holds and the page does not show. */
  remarks: string[];
}

/** An empty document for a reader to fill. */
export const newDocument = (): FlowDocument => ({ blocks: [], header: [], footer: [], elsewhere: [], notes: [], remarks: [] });

export const paragraph = (inlines: Inline[] = [], more: Partial<Paragraph> = {}): Paragraph => ({ kind: 'paragraph', inlines, ...more });

/** '#rrggbb' for what a file calls a colour ('FF0000', '#f00', '#FF0000'), or undefined. Nothing else reaches a style. */
export function hexColour(raw: string | undefined): string | undefined {
  const hex = raw?.trim().replace(/^#/, '').toLowerCase();
  if (hex === undefined) return undefined;
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`;
  return /^[0-9a-f]{3}$/.test(hex) ? `#${[...hex].map((digit) => digit + digit).join('')}` : undefined;
}

/** Whether a web address names a computer as the internet allows it: 253 letters at most, and 63 from dot to dot. */
function hasHost(link: string): boolean {
  const host = link.replace(/[\t\n\r]/g, '').replace(/^https?:[\\/]*/i, '').split(/[\\/?#]/, 1)[0].split('@').pop() ?? '';
  return host.length <= 253 && host.split(/[.。．｡:]/).every((label) => label.length <= 63);
}

/** A link a file may carry: http, https, mailto, tel, or '#name' for a spot in the document. Anything else is no link. */
export function safeLink(raw: string | undefined): string | undefined {
  const link = raw?.trim();
  if (!link || link.length > 4_000) return undefined;
  if (link.startsWith('#')) return link.length > 1 ? link : undefined;
  if (/^www\.[^\s]+$/i.test(link)) return hasHost(link) ? `https://${link}` : undefined;
  if (!/^(?:https?:\/\/|mailto:|tel:)[^\s]/i.test(link) || (/^http/i.test(link) && !hasHost(link))) return undefined;
  try { return new URL(link).href; } catch { return undefined; }
}

const LOOKS: (keyof Look)[] = ['bold', 'italic', 'underline', 'strike', 'colour', 'ground', 'size', 'font', 'raise', 'caps'];
const sameLook = (a: Look, b: Look): boolean => a === b || LOOKS.every((key) => (a[key] || undefined) === (b[key] || undefined));

/** Adds text, joined to the run before when it looks the same: files cut a sentence into dozens of runs. */
export function addText(inlines: Inline[], text: string, look: Look = {}, link?: string): void {
  if (!text) return;
  const last = inlines[inlines.length - 1];
  if (last?.kind === 'text' && last.link === link && sameLook(last.look, look)) last.text += text;
  else inlines.push(link === undefined ? { kind: 'text', text, look } : { kind: 'text', text, look, link });
}

/** Every paragraph in `blocks`, also those in tables and boxes, in reading order. */
export function* paragraphsOf(blocks: Block[]): Generator<Paragraph> {
  for (const block of blocks) {
    if (block.kind === 'paragraph') yield block;
    else if (block.kind === 'box') yield* paragraphsOf(block.blocks);
    else if (block.kind === 'table') for (const row of block.rows) for (const cell of row.cells) yield* paragraphsOf(cell.blocks);
  }
}

/** The paragraph's words alone, with its list mark. */
export function wordsOf(one: Paragraph): string {
  const text = one.inlines.map((inline) => (inline.kind === 'text' ? inline.text : inline.kind === 'break' ? '\n' : inline.kind === 'gap' ? '\t' : '')).join('');
  return one.mark ? `${one.mark.text} ${text}` : text;
}

/** Links inside the document only where they lead somewhere, and only the spots something leads to. */
export function settleLinks(doc: FlowDocument): void {
  const all = [doc.header, doc.blocks, doc.footer, doc.elsewhere, ...doc.notes.map((note) => note.blocks)];
  const spots = new Set<string>();
  const wanted = new Set<string>();
  for (const blocks of all) for (const { inlines } of paragraphsOf(blocks)) for (const inline of inlines) {
    if (inline.kind === 'spot') spots.add(inline.name);
    else if ((inline.kind === 'text' || inline.kind === 'picture') && inline.link?.startsWith('#')) wanted.add(inline.link.slice(1));
  }
  if (!spots.size && !wanted.size) return;
  for (const blocks of all) for (const one of paragraphsOf(blocks)) {
    one.inlines = one.inlines.filter((inline) => inline.kind !== 'spot' || wanted.has(inline.name));
    for (const inline of one.inlines) if ((inline.kind === 'text' || inline.kind === 'picture') && inline.link?.startsWith('#') && !spots.has(inline.link.slice(1))) delete inline.link;
  }
}

/** Whether there is anything to see: a word, a picture, a line. */
export const isEmpty = (blocks: Block[]): boolean => {
  for (const one of paragraphsOf(blocks)) if (one.edges || one.inlines.some((inline) => inline.kind === 'picture' || (inline.kind === 'text' && inline.text.trim() !== ''))) return false;
  return true;
};
