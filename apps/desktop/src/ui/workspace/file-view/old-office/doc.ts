// Word 97–2003. A field keeps the saved result after its separator, not the instruction (which might name a file outside the
// document). A box or a choice of a form has no result: what it is set to stands in the Data stream.
// Owns: stories, paragraphs, fields, symbols and footnote references (lists.ts reads the lists). Never: runs a field, or shows a sign
// it could not read as another.

import { Counting } from '../word/counting.ts';
import { addText, newDocument, paragraph, safeLink, WORD_LIMITS, type Block, type FlowDocument, type Note } from '../word/model.ts';
import { check, large, locked, u16, u32, type Bytes } from './binary.ts';
import { stream, type Storage } from './cfb.ts';
import { Flow } from './flow.ts';
import type { Letters } from './letters.ts';
import { count, listsOf, type Lists } from './lists.ts';
import { noteNumbers } from './note-numbers.ts';
import { field, find, pieces, type Para, type Range } from './pieces.ts';
import { fontsOf, formState, symbolOf, typed, type Font } from './signs.ts';
import { stylesOf } from './styles.ts';

interface Story {
  doc: FlowDocument;
  text: string;
  ranges: Range[];
  /** Notes by where they are referred to: those Word counts, and those with a mark of their own. */
  notes: Map<number, number>;
  signed: Map<number, number>;
  fonts: Font[];
  lists: Lists;
  data?: Bytes;
  blocks: number;
  marks: number;
  /** What the reader has to be told about. */
  pictures: boolean;
  columns: boolean;
  signs: boolean;
  deep: boolean;
}

interface Field {
  from: number;
  hidden: boolean;
  /** Where the words on a button begin: they stand in the instruction itself. */
  label?: number;
  link?: string;
  /** A box or a choice whose state stands on the page. */
  shown?: boolean;
  /** It was looked up, once, whether this is a box or a choice and what it is set to. */
  asked?: boolean;
  /** How many texts stood on the page before its result. */
  said?: number;
}

/** What stands on the page where a sign could not be read. */
const UNREAD = '[?]';
/** So many steps – stretches of text, marks and signs – are read; nobody reads through more. */
const MARKS = 400_000;
/** What looking up a box or a choice counts, in steps. */
const LOOKED_UP = 10;
/** The longest mark somebody gives a note by hand, such as "10" or "***". */
const LONGEST = 10;

/** Whether the field is a box (1) or a choice (2) of a form. */
function formKind(instruction: string): 1 | 2 | undefined {
  const name = /^\s*FORM(CHECKBOX|DROPDOWN)\b/i.exec(instruction)?.[1];
  return name ? (name.toUpperCase() === 'CHECKBOX' ? 1 : 2) : undefined;
}

/** How a button's instruction begins: its kind, then what it calls or where it leads. */
const BUTTON = /^\s*(?:MACRO|GOTO)BUTTON\s+[^\s\x00-\x1f]+ ?/i;
/** Fields Word works out anew each time, often without saving what they show. */
const UNSAVED = /^\s*(?:AUTONUM(?:LGL|OUT)?|LISTNUM|EQ|SYMBOL)\b/i;

function words(story: Story, text: string, letters: Letters): string {
  const { fonts } = story;
  const unread = () => {
    story.signs = true;
    if (++story.marks <= MARKS) return UNREAD;
    story.doc.cut = true;
    return '';
  };
  // some programs do not mark the "(" of a symbol as a sign, others mark a whole sentence as one
  const marks = letters.special ? /^[<>(]+$/ : letters.symbol && /^\(+$/;
  if (!marks || !marks.test(text)) return typed(text, fonts[letters.plain ?? -1], fonts[letters.other ?? -1]).replace(/[\uf000-\uf0ff]/g, unread);
  // a "<" and a ">" are the ends of a content control, a "(" is a symbol
  return text.replace(/[<>]/g, '').replace(/\(/g, () => (letters.symbol && symbolOf(letters.symbol, fonts)) ?? unread());
}

/** Where fields begin that have neither a result nor an end. What follows such a mark is text; as an instruction all of it would be gone. */
function endless(text: string, start: number, end: number): Set<number> {
  const open: number[] = []; // -1: it has its result
  for (let at = start; at < end; at++) {
    const code = text.charCodeAt(at);
    if (code === 19) {
      if (open.push(at) > MARKS) large();
    } else if (code === 20 && open.length) open[open.length - 1] = -1;
    else if (code === 21) open.pop();
  }
  return new Set(open.filter((at) => at >= 0));
}

/** The words a note begins with. */
function leadOf(note: Note) {
  const lead = note.blocks[0]?.kind === 'paragraph' ? note.blocks[0].inlines[0] : undefined;
  return lead?.kind === 'text' ? lead : undefined;
}

/** A note with a mark of its own, such as a star. The mark begins the words of the note too, where the page draws it itself. */
function sign(note: Note, mark: string): void {
  if (!mark.trim()) return;
  note.mark = mark;
  const lead = leadOf(note);
  if (!lead?.text.startsWith(mark)) return;
  const rest = lead.text.slice(mark.length);
  if (!/[\p{L}\p{N}]$/u.test(mark) || !/^[\p{L}\p{N}]/u.test(rest)) lead.text = rest.trimStart(); // "a" does not stand before "apples"
}

function read(story: Story, start: number, end: number): Block[] {
  const { text, doc, ranges, data } = story;
  const loose = endless(text, start, end);
  const flow = new Flow();
  const counting = new Counting();
  let counted: Para | undefined; // has its number, and goes on behind the end of a page
  let line = paragraph();
  let run = find(ranges, start);
  const fields: Field[] = [];
  let hidden = 0;
  let said = 0;
  const instruction = (one: Field, to: number) => text.slice(one.from, Math.min(to, one.from + 4096));
  for (let cp = start; cp < end && !doc.cut;) {
    if (++story.marks > MARKS) { doc.cut = true; break; }
    while (ranges[run].end <= cp) run++;
    const { letters, para, end: stop } = ranges[run];
    const { look } = letters;
    const code = text.charCodeAt(cp);
    const current = fields.at(-1);
    if (current?.hidden && cp === current.label) {
      current.hidden = false;
      hidden--;
    }
    if (code === 19) {
      if (loose.has(cp)) { cp++; continue; }
      if (fields.length >= 32) large();
      const from = cp + 1;
      const button = BUTTON.exec(text.slice(from, from + 300))?.[0];
      fields.push({ from, hidden: true, label: button ? from + button.length : undefined });
      hidden++;
    } else if (code === 20) {
      if (current?.label !== undefined) { // a saved result would say the words on the button again
        if (!current.hidden) hidden++;
        Object.assign(current, { hidden: true, shown: true, label: undefined });
      } else if (current?.hidden && !current.shown) {
        current.hidden = false;
        current.said = said;
        hidden--;
        current.link = safeLink(/^HYPERLINK\s+"([^"]+)"/i.exec(instruction(current, cp).trim())?.[1]);
      }
    } else if (code === 21) {
      fields.pop();
      if (current?.hidden) hidden--;
      const asked = current && !current.shown && !hidden && (current.said ?? said) === said ? instruction(current, cp) : '';
      if (!letters.hidden && (formKind(asked) || (current?.hidden && UNSAVED.test(asked)))) {
        addText(line.inlines, UNREAD, look);
        story.signs = true;
      }
    } else if (code >= 32) {
      const first = cp;
      const note = hidden || letters.hidden ? undefined : story.signed.get(cp);
      const limit = Math.min(end, stop, (current?.hidden && current.label) || end);
      if (note !== undefined) {
        let mark = words(story, text[cp++], letters);
        // the file only names the first letter of the mark; the others are those with which the note begins too
        while (cp < limit && cp - first < LONGEST && text[cp] > ' ' && !story.signed.has(cp)) {
          const longer = words(story, text.slice(first, cp + 1), letters);
          if (!leadOf(doc.notes[note])?.text.startsWith(longer)) break;
          mark = longer;
          cp++;
        }
        sign(doc.notes[note], mark);
        line.inlines.push({ kind: 'note', note });
        continue;
      }
      do { cp++; } while (cp < limit && text.charCodeAt(cp) >= 32 && !story.signed.has(cp));
      if (!hidden && !letters.hidden) {
        addText(line.inlines, words(story, text.slice(first, cp), letters), look, current?.link);
        said++;
      }
      continue;
    } else if (code === 1 && hidden === 1 && current?.hidden && !current.shown && !current.asked && letters.object !== undefined && !letters.hidden) {
      current.asked = true;
      story.marks += LOOKED_UP;
      const kind = formKind(instruction(current, cp));
      const state = kind && data && formState(data, letters.object, kind);
      if (state !== undefined) {
        addText(line.inlines, state, look);
        current.shown = true;
      }
    } else if (!hidden && (code === 7 || code === 13 || code === 12)) {
      // the end of a paragraph that was taken out in a tracked change: its words run on into the next one. Where all of it is hidden,
      // no empty line is left
      const next = cp + 1 < stop ? para : ranges[run + 1]?.para;
      if (code === 13 && (letters.deleted || (letters.hidden && !line.inlines.length)) && !para.row && !para.cell && cp + 1 < end && next?.depth === para.depth) { cp++; continue; }
      if (++story.blocks > WORD_LIMITS.blocks) { doc.cut = true; break; }
      if (para.style > 0 && para.style < 10) line.level = para.style;
      // a page may end inside a paragraph, which has one number all the same; the end of a row and hidden words have none
      if (para !== counted && !para.row && (line.inlines.length || (code !== 12 && !letters.hidden))) {
        count(story.lists, counting, line, para, look);
        counted = para;
      }
      if (code !== 12) counted = undefined; // the next one may say the same of itself, word for word
      flow.add(line, code, para);
      line = paragraph();
      if (code === 12 && !para.depth) flow.blocks.push({ kind: 'page' });
    } else if (!hidden && !letters.hidden) {
      if (code === 1 || code === 8) story.pictures = true;
      else if (code === 2) {
        const note = story.notes.get(cp);
        if (note !== undefined) line.inlines.push({ kind: 'note', note });
      } else if (code === 9) line.inlines.push({ kind: 'gap' });
      else if (code === 10 || code === 11) line.inlines.push({ kind: 'break' });
      else if (code === 14 && line.inlines.length) line.inlines.push({ kind: 'break' }); // the next column of the page
      else if (code === 30 || code === 31) addText(line.inlines, code === 30 ? '\u2011' : '\u00ad', look);
    }
    cp++;
  }
  if (line.inlines.length) flow.add(line, 13, { ...ranges[run].para, row: false, cell: false });
  if (!flow.settle(!!doc.cut)) story.columns = true;
  if (flow.deep) story.deep = true;
  return flow.blocks;
}

export function readDoc(folder: Storage): FlowDocument {
  const main = stream(folder, 'WordDocument');
  check(main && u16(main, 0) === 0xa5ec);
  const flags = u16(main, 10);
  if (flags & 0x8100) locked();
  const table = stream(folder, flags & 0x200 ? '1Table' : '0Table');
  check(table && u16(main, 2) >= 0xc1);
  const offsets = [0];
  for (let p = 76; p <= 104; p += 4) offsets.push(offsets.at(-1)! + u32(main, p));
  const doc = newDocument();
  const data = stream(folder, 'Data');
  const styles = stylesOf(field(main, table, 1), data);
  const { far, ...letters } = pieces(main, table, data, offsets[8], styles);
  const fonts = fontsOf(field(main, table, 15));
  const story: Story = {
    doc, data, ...letters, notes: new Map(), signed: new Map(), fonts, lists: listsOf(main, table, fonts, far, styles),
    blocks: 0, marks: 0, pictures: false, columns: false, signs: false, deep: false,
  };
  const numberOf = noteNumbers(main, table);
  for (const [kind, index, position] of [['foot', 1, 2], ['end', 5, 46]] as const) {
    const base = offsets[index];
    const length = offsets[index + 1] - base;
    if (!length) continue;
    const refs = field(main, table, position);
    const cuts = field(main, table, position + 1);
    const n = Math.floor((refs.length - 4) / 6);
    if (n <= 0 || cuts.length < 4 * (n + 1)) {
      doc.elsewhere.push(...read(story, base, base + length));
      continue;
    }
    if (n > WORD_LIMITS.notes) large();
    for (let i = 0; i < n; i++) {
      const a = u32(cuts, i * 4);
      const b = u32(cuts, i * 4 + 4);
      check(a <= b && b <= length);
      const at = u32(refs, i * 4);
      const inText = at < offsets[1]; // a damaged file names a place outside the text: such a note keeps its words, and nothing refers to it
      if (inText && story.ranges[find(story.ranges, at)].letters.hidden) continue; // the page leaves its mark out, and the note with it
      const own = inText && !u16(refs, 4 * (n + 1) + 2 * i) && story.text.charCodeAt(at) >= 32; // its mark stands in the text and is not counted
      if (inText) (own ? story.signed : story.notes).set(at, doc.notes.length);
      doc.notes.push({ mark: own ? '*' : numberOf(kind, at), kind, blocks: read(story, base + a, base + b) });
    }
  }
  doc.blocks = read(story, 0, offsets[1]);
  doc.header = read(story, offsets[2], offsets[3]);
  for (const i of [4, 6, 7]) doc.elsewhere.push(...read(story, offsets[i], offsets[i + 1]));
  if (story.columns) doc.remarks.push('The columns of a table could not be read. Its words stand one below the other.');
  if (story.lists.torn) doc.remarks.push('The numbers of its lists could not be read.');
  if (story.signs) doc.remarks.push('Some boxes, choices or symbols could not be read. They stand as [?].');
  if (story.lists.strange) doc.remarks.push('Some marks of its lists could not be read. They stand as a dot.');
  if (story.deep) doc.remarks.push('Tables deep inside other tables are shown as plain text.');
  if (story.pictures || (flags & 8)) doc.remarks.push('Pictures and drawings are not shown.');
  return doc;
}
