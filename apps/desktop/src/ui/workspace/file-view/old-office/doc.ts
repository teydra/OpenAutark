// Word 97–2003. A field keeps the saved result after its separator, not the instruction (which might name a file outside the
// document). A box or a choice of a form has no result: what it is set to stands in the Data stream.
// Owns: stories, paragraphs, fields, symbols and footnote references. Never: runs a field, or shows a sign it could not read as another.

import { addText, newDocument, paragraph, safeLink, WORD_LIMITS, type Block, type FlowDocument } from '../word/model.ts';
import { check, large, locked, u16, u32, type Bytes } from './binary.ts';
import { stream, type Storage } from './cfb.ts';
import { Flow } from './flow.ts';
import { field, pieces, type Letters, type Range } from './pieces.ts';
import { fontsOf, formState, symbolOf, typed, type Font } from './signs.ts';

interface Story {
  doc: FlowDocument;
  text: string;
  ranges: Range[];
  notes: Map<number, number>;
  fonts: Font[];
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
  link?: string;
  /** A box or a choice whose state stands on the page. */
  shown?: boolean;
  /** How many texts stood on the page before its result. */
  said?: number;
}

/** What stands on the page where a sign could not be read. */
const UNREAD = '[?]';

/** Whether the field is a box (1) or a choice (2) of a form. */
function formKind(instruction: string): 1 | 2 | undefined {
  const name = /^\s*FORM(CHECKBOX|DROPDOWN)\b/i.exec(instruction)?.[1];
  return name ? (name.toUpperCase() === 'CHECKBOX' ? 1 : 2) : undefined;
}

function words(story: Story, text: string, letters: Letters): string {
  const { fonts } = story;
  const unread = () => { story.signs = true; return UNREAD; };
  if (!letters.special) return typed(text, fonts[letters.plain ?? -1], fonts[letters.other ?? -1]).replace(/[\uf000-\uf0ff]/g, unread);
  // a "<" and a ">" are the ends of a content control, a "(" is a symbol
  return text.replace(/[<>]/g, '').replace(/\(/g, () => (letters.symbol && symbolOf(letters.symbol, fonts)) ?? unread());
}

function read(story: Story, start: number, end: number): Block[] {
  const { text, doc, ranges, data } = story;
  const flow = new Flow();
  let line = paragraph();
  let run = 0;
  let hi = ranges.length;
  while (run < hi) {
    const mid = (run + hi) >> 1;
    if (ranges[mid].end <= start) run = mid + 1;
    else hi = mid;
  }
  const fields: Field[] = [];
  let hidden = 0;
  let said = 0;
  const instruction = (one: Field, to: number) => text.slice(one.from, Math.min(to, one.from + 4096));
  for (let cp = start; cp < end && !doc.cut;) {
    if (++story.marks > 400_000) { doc.cut = true; break; }
    while (ranges[run].end <= cp) run++;
    const { letters, para, end: stop } = ranges[run];
    const { look } = letters;
    const code = text.charCodeAt(cp);
    const current = fields.at(-1);
    if (code === 19) {
      if (fields.length >= 32) large();
      fields.push({ from: cp + 1, hidden: true });
      hidden++;
    } else if (code === 20) {
      if (current?.hidden && !current.shown) {
        current.hidden = false;
        current.said = said;
        hidden--;
        current.link = safeLink(/^HYPERLINK\s+"([^"]+)"/i.exec(instruction(current, cp).trim())?.[1]);
      }
    } else if (code === 21) {
      fields.pop();
      if (current?.hidden) hidden--;
      if (current && !current.shown && !hidden && (current.said ?? said) === said && formKind(instruction(current, cp))) {
        addText(line.inlines, UNREAD, look);
        story.signs = true;
      }
    } else if (code >= 32) {
      const first = cp;
      const limit = Math.min(end, stop);
      do { cp++; } while (cp < limit && text.charCodeAt(cp) >= 32);
      if (!hidden && !letters.hidden) {
        addText(line.inlines, words(story, text.slice(first, cp), letters), look, current?.link);
        said++;
      }
      continue;
    } else if (code === 1 && hidden === 1 && current?.hidden && !current.shown && letters.object !== undefined && !letters.hidden) {
      const kind = formKind(instruction(current, cp));
      const state = kind && data && formState(data, letters.object, kind);
      if (state !== undefined) {
        addText(line.inlines, state, look);
        current.shown = true;
      }
    } else if (!hidden) {
      if (code === 7 || code === 13 || code === 12) {
        if (++story.blocks > WORD_LIMITS.blocks) { doc.cut = true; break; }
        line.level = para.level;
        flow.add(line, code, para);
        line = paragraph();
        if (code === 12 && !para.depth) flow.blocks.push({ kind: 'page' });
      } else if (code === 1 || code === 8) story.pictures = true;
      else if (code === 2) {
        const note = story.notes.get(cp);
        if (note !== undefined) line.inlines.push({ kind: 'note', note });
      } else if (code === 9) line.inlines.push({ kind: 'gap' });
      else if (code === 11 || code === 10) line.inlines.push({ kind: 'break' });
      else if (code === 30 || code === 31) addText(line.inlines, code === 30 ? '\u2011' : '\u00ad', look);
    }
    cp++;
  }
  if (line.inlines.length) flow.add(line, 13, { depth: ranges[run].para.depth });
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
  const story: Story = {
    doc, data, ...pieces(main, table, data, offsets[8]), notes: new Map(), fonts: fontsOf(field(main, table, 15)),
    blocks: 0, marks: 0, pictures: false, columns: false, signs: false, deep: false,
  };
  for (const [index, position] of [[1, 2], [5, 46]]) {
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
      story.notes.set(u32(refs, i * 4), doc.notes.length);
      doc.notes.push({ mark: String(i + 1), kind: index === 1 ? 'foot' : 'end', blocks: read(story, base + a, base + b) });
    }
  }
  doc.blocks = read(story, 0, offsets[1]);
  doc.header = read(story, offsets[2], offsets[3]);
  for (const i of [4, 6, 7]) doc.elsewhere.push(...read(story, offsets[i], offsets[i + 1]));
  if (story.columns) doc.remarks.push('The columns of a table could not be read. Its words stand one below the other.');
  if (story.signs) doc.remarks.push('Some boxes, choices or symbols could not be read. They stand as [?].');
  if (story.deep) doc.remarks.push('Tables deep inside other tables are shown as plain text.');
  if (story.pictures || (flags & 8)) doc.remarks.push('Pictures and drawings are not shown.');
  return doc;
}
