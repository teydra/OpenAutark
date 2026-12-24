// Word 97–2003. A table row ends with an extra cell mark; a field keeps the saved result after its
// separator, not the instruction (which might name a file outside the document).
// Owns: stories, paragraphs, simple table rows and footnote references. Never: runs a field.

import { addText, newDocument, paragraph, safeLink, WORD_LIMITS, type Block, type FlowDocument, type Paragraph, type Row } from '../word/model.ts';
import { check, large, locked, u16, u32, type Bytes } from './binary.ts';
import { stream, type Storage } from './cfb.ts';
import { field, pieces, type Range } from './pieces.ts';

interface Story {
  doc: FlowDocument;
  text: string;
  ranges: Range[];
  notes: Map<number, number>;
  blocks: number;
  marks: number;
  pictures: boolean;
}

function read(story: Story, start: number, end: number): Block[] {
  const { text, doc, ranges } = story;
  const blocks: Block[] = [];
  let line = paragraph();
  let row: Row = { cells: [] };
  let held: Paragraph[] = []; // a cell's paragraphs before its last one, which the cell mark ends
  let run = 0;
  let hi = ranges.length;
  while (run < hi) {
    const mid = (run + hi) >> 1;
    if (ranges[mid].end <= start) run = mid + 1;
    else hi = mid;
  }
  function finish(cell: boolean, rowEnd?: boolean) {
    if (++story.blocks > WORD_LIMITS.blocks) { doc.cut = true; return; }
    if (!cell && rowEnd === false) held.push(line);
    else if (!cell && !row.cells.length) { for (const one of held) blocks.push(one); held = []; blocks.push(line); }
    else if ((rowEnd ?? (!line.inlines.length && row.cells.length)) || !cell || row.cells.length >= WORD_LIMITS.columns) {
      const last = blocks.at(-1);
      const table = last?.kind === 'table' ? last : { kind: 'table' as const, widths: [], rows: [] as Row[] };
      if (last !== table) blocks.push(table);
      table.rows.push(row);
      row = { cells: [] };
      for (const one of held) blocks.push(one);
      held = [];
      if (line.inlines.length) blocks.push(line);
    } else { row.cells.push({ across: 1, down: 1, blocks: [...held, line] }); held = []; }
    line = paragraph();
  }
  const fields: { from: number; hidden: boolean; link?: string }[] = [];
  let hidden = 0;
  for (let cp = start; cp < end && !doc.cut;) {
    if (++story.marks > 400_000) { doc.cut = true; break; }
    while (ranges[run].end <= cp) run++;
    const { level, look, end: stop, hidden: omitted, rowEnd } = ranges[run];
    const code = text.charCodeAt(cp);
    if (code === 19) {
      if (fields.length >= 32) large();
      fields.push({ from: cp + 1, hidden: true });
      hidden++;
    } else if (code === 20) {
      const current = fields.at(-1);
      if (current?.hidden) {
        current.hidden = false;
        hidden--;
        const instruction = text.slice(current.from, Math.min(cp, current.from + 4096)).trim();
        current.link = safeLink(/^HYPERLINK\s+"([^"]+)"/i.exec(instruction)?.[1]);
      }
    } else if (code === 21) {
      if (fields.pop()?.hidden) hidden--;
    } else if (code >= 32) {
      const first = cp;
      const limit = Math.min(end, stop);
      do { cp++; } while (cp < limit && text.charCodeAt(cp) >= 32);
      if (!hidden && !omitted) addText(line.inlines, text.slice(first, cp), look, fields.at(-1)?.link);
      continue;
    } else if (!hidden) {
      if (code === 7 || code === 13 || code === 12) {
        line.level = level;
        finish(code === 7, rowEnd);
        if (code === 12 && rowEnd !== false) blocks.push({ kind: 'page' });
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
  if (line.inlines.length || row.cells.length || held.length) finish(false);
  return blocks;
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
  const story: Story = { doc, ...pieces(main, table, offsets[8]), notes: new Map(), blocks: 0, marks: 0, pictures: false };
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
  if (story.pictures || (flags & 8)) doc.remarks.push('Pictures and drawings are not shown.');
  return doc;
}
