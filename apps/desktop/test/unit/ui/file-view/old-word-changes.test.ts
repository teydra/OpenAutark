// What somebody hid or took out of an old Word file still stands in it. Shown, it can be the price nobody should see; a word left out
// by mistake can be the "not" of a clause. Whether a letter is on the page is said beside it, by its styles, or for a whole piece.
// Owns: which letters of a .doc file the page shows, and which look and sign a style or a piece gives them. Never: numbers of lists or notes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type Block, type FlowDocument } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { num, word } from './old-office-files.ts';
import { cells, entry, row, says, Store, wordFile, type Extras, type Line, type PieceOf } from './old-word-files.ts';
import { styles } from './old-word-list-files.ts';

async function open(lines: Line[], extras: Extras = {}, store?: Store): Promise<FlowDocument> {
  const bytes = wordFile(lines, store, extras);
  const page = await parseOld(bytes, { name: 'a.doc', mime: '', blob: new Blob([bytes]) });
  assert(page.kind === 'word');
  return page.doc;
}
const read = (doc: FlowDocument): string[] => [...paragraphsOf(doc.blocks)].map(wordsOf);

const hide = (value: number) => entry(0x083c, value);
test('an edit that moves a line out of a table or into one moves it on the page', async () => {
  const IN = entry(0x2416, 1);
  const deep = (by: number) => entry(0x6649, num(by));
  const more = (by: number) => entry(0x664a, num(by >>> 0));
  const page = (blocks: Block[]): string => blocks.map((one) => (one.kind === 'table' ? `[${one.rows.map((line) => line.cells.map((cell) => page(cell.blocks)).join(' | ')).join(' / ')}]` : one.kind === 'paragraph' ? wordsOf(one) : '')).filter(Boolean).join(', ');
  const edges = cells([0, 2000, 4000]);
  const first = async (list: Bytes[], beside: number | Bytes[]) => {
    const doc = await open([{ runs: ['a\r'], list }, ...row(['x', 'y'], edges), says('end\r')], { pieces: [{ letters: 2, beside }] });
    assert.deepEqual(doc.remarks, []);
    return page(doc.blocks);
  };
  const [inside, outside] = ['[a, x | y], end', 'a, [x | y], end'];
  for (const own of [[IN], [IN, deep(1)]]) {
    assert.equal(await first(own, 0), inside);
    for (const beside of [[more(-1)], [more(-3)], [deep(0)], [entry(0x2416, 0)], 0x18 << 1]) assert.equal(await first(own, beside), outside);
    for (const beside of [[IN], [deep(1)], [more(-1), more(1)], [entry(0x2416, 0), IN], 0x18 << 1 | 1 << 8]) assert.equal(await first(own, beside), inside);
  }
  for (const beside of [[more(1)], [deep(1)], [IN], 0x18 << 1 | 1 << 8]) assert.equal(await first([], beside), inside);
  // a line put between the cells of a row, and the end of a row, which stays one
  const [rent, amount, end] = row(['Rent', '900'], edges);
  const put = await open([rent, says('about\r'), amount, end, says('end\r')], { pieces: [{ letters: 5, beside: 0 }, { letters: 6, beside: [IN, more(1)] }] });
  assert.deepEqual([page(put.blocks), put.remarks], ['[Rent | about, 900], end', []]);
  const whole = await open([rent, amount, end, says('end\r')], { pieces: [{ letters: 9, beside: 0 }, { letters: 1, beside: [more(-1)] }] });
  assert.deepEqual([page(whole.blocks), whole.remarks], ['[Rent | 900], end', []]);
});

test('words typed later belong to the paragraph they are read in, not to the one they are stored beside', async () => {
  const sheet = styles([{}, { base: 0, letters: [hide(1)] }]);
  const from = (at: number, letters: number, beside: number | Bytes[] = 0): PieceOf => ({ from: at, letters, beside });
  const secret = (text: string): Line => ({ runs: [text], style: 1 });
  const rent = await open([says('The rent is  euro.\r'), secret('900secret\r'), says('end\r')], { styles: sheet, pieces: [from(0, 12), from(19, 3), from(12, 7), from(22, 7)] });
  assert.deepEqual(read(rent), ['The rent is 900 euro.', 'end']);
  const hidden = await open([says('x\r'), secret('\r'), says('secretend\r')], { styles: sheet, pieces: [from(0, 2), from(3, 6), from(2, 1), from(9, 4)] });
  assert.deepEqual(read(hidden), ['x', 'end']);
  // an edit of the words alone does not give their paragraph a style, one of its end does
  const style = (at: number) => [entry(0x4600, word(at))];
  assert.deepEqual(read(await open([says('Rent 900\r'), says('end\r')], { styles: sheet, pieces: [from(0, 5, style(1)), from(5, 4)] })), ['Rent 900', 'end']);
  assert.deepEqual(read(await open([says('Rent 900\r'), says('end\r')], { styles: sheet, pieces: [from(0, 5), from(5, 4, style(1))] })), ['end']);
  // where the page of a paragraph is damaged, its words do not take the style of a later one
  for (const lost of [0, 1]) {
    const lines = [says('Rent 900 \r'), secret('x\r'), says('end\r')];
    if (lost) lines.reverse();
    const at = lost ? [6, 4, 0] : [0, 10, 12];
    lines[lost ? 2 : 0].lost = true;
    assert.deepEqual(read(await open(lines, { styles: sheet, pieces: [from(at[0], 9), from(at[1], 2), from(at[2], 4), from(at[0] + 9, 1)] })).slice(0, 2), ['Rent 900 ', 'end']);
  }
});
