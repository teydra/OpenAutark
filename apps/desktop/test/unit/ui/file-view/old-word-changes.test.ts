// What somebody hid or took out of an old Word file still stands in it. Shown, it can be the price nobody should see; a word left out
// by mistake can be the "not" of a clause. Whether a letter is on the page is said beside it, by its styles, or for a whole piece.
// Owns: which letters of a .doc file the page shows, and which look and sign a style or a piece gives them. Never: numbers of lists or notes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type Block, type FlowDocument } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { num, word } from './old-office-files.ts';
import { cells, entry, row, says, Store, symbol, wordFile, type Extras, type Line, type PieceOf, type Run } from './old-word-files.ts';
import { styles } from './old-word-list-files.ts';

async function open(lines: Line[], extras: Extras = {}, store?: Store): Promise<FlowDocument> {
  const bytes = wordFile(lines, store, extras);
  const page = await parseOld(bytes, { name: 'a.doc', mime: '', blob: new Blob([bytes]) });
  assert(page.kind === 'word');
  return page.doc;
}
const read = (doc: FlowDocument): string[] => [...paragraphsOf(doc.blocks)].map(wordsOf);

const hide = (value: number) => entry(0x083c, value);
const GONE = entry(0x0800, 1);
/** Letters with a style of their own. */
const styled = (text: string, style: number, ...list: Bytes[]): Run => [text, entry(0x4a30, word(style)), ...list];
const font = (at: number): Bytes[] => [entry(0x4a4f, word(at)), entry(0x4a51, word(at))];

test('what a style hides is hidden, and letters may say otherwise', async () => {
  const sheet = styles([
    {}, { base: 0, letters: [hide(1)] }, { base: 1 }, { base: 1, letters: [hide(0x81)] },
    { forLetters: true, letters: [hide(1)] }, { forLetters: true, letters: [hide(0x81)] }, { base: 4, forLetters: true },
  ]);
  const letters: Run[] = ['a', ['b', hide(0)], ['c', hide(0x81)], ['d', hide(0x80)], ['e', hide(1)], styled('f', 4), styled('g', 5), styled('h', 6), styled('i', 4, hide(0x81)), styled('j', 5, hide(0x81)), ['k', hide(1), hide(0)], '\r'];
  const line = (style: number): Line => ({ runs: letters, style });
  const doc = await open([line(0), line(1), line(2), line(3)], { styles: sheet });
  assert.deepEqual(read(doc), ['abdijk', 'bcgik', 'bcgik', 'abdijk']);
  assert.deepEqual(doc.remarks, []);
});

test('a paragraph hidden as a whole leaves no empty line, and one with an empty line stays', async () => {
  const sheet = styles([{}, { base: 0, letters: [hide(1)] }]);
  const doc = await open([says('Price 100\r'), { runs: ['internal: 80\r'], style: 1 }, { runs: ['\r'], style: 1 }, says('\r'), says('Thanks\r'), { runs: ['end\r'], style: 1 }], { styles: sheet });
  assert.deepEqual(read(doc).slice(0, 3), ['Price 100', '', 'Thanks']);
  assert(read(doc).slice(3).every((line) => line === ''));
});

test('a tab, a break and a hyphen that were taken out or are hidden are gone', async () => {
  for (const out of [GONE, hide(1)]) {
    const doc = await open([
      ...['\t', '\x0b', '\x0e'].map((sign): Line => ({ runs: ['a', [sign, out], 'b', sign, 'c\r'] })),
      { runs: ['1', ['\x1e', out], '00', '\x1e', '1', ['\x1f', out], '2\r'] },
      { runs: ['a', ['\x01', out, entry(0x0855, 1)], ['\x08', out, entry(0x0855, 1)], 'b\r'] },
    ]);
    assert.deepEqual(read(doc), ['ab\tc', 'ab\nc', 'ab\nc', '100\u2011 12'.replace(' ', ''), 'ab']);
    assert.deepEqual(doc.remarks, []);
  }
});

test('two paragraphs whose end was taken out read as one', async () => {
  const doc = await open([{ runs: ['The rent ', ['is\r', GONE]] }, { runs: ['is 900.\r'] }, { runs: ['Kept', ['\r', hide(1)]] }, says('apart\r')]);
  assert.deepEqual(read(doc), ['The rent is 900.', 'Kept', 'apart']);
});

test('what stands in the next column of the page does not run into the one before', async () => {
  const doc = await open([says('100,00\x0e200,00\r'), says('\x0eNext\r')]);
  assert.deepEqual(read(doc), ['100,00\n200,00', 'Next']);
});

test('an edit laid over a whole piece counts like one at the letters', async () => {
  const short = (entryOf: number, value: number) => entryOf << 1 | value << 8;
  const doc = await open([{ runs: ['one two three four five six\r'] }, says('Head\r'), says('rest\r')], {
    styles: styles([{}, { base: 0 }]),
    pieces: [
      { letters: 4, beside: 0 }, { letters: 4, beside: short(0x5c, 1) }, { letters: 6, beside: [GONE] },
      { letters: 5, beside: short(0x55, 1) }, { letters: 5, beside: [entry(0x0836, 1), entry(0x2a3e, 1)] }, { letters: 4, beside: short(0x41, 0) },
      { letters: 5, beside: [entry(0x4600, word(1))] },
    ],
  });
  assert.deepEqual(read(doc), ['one four five six', 'Head', 'rest']);
  const [first, head, rest] = paragraphsOf(doc.blocks);
  assert.deepEqual(first.inlines.map((one) => one.kind === 'text' && [one.text, !!one.look.bold, !!one.look.italic, !!one.look.underline]),
    [['one ', false, false, false], ['four ', true, false, false], ['five ', false, true, true], ['six', false, false, false]]);
  assert.deepEqual([head.level, rest.level], [1, undefined]);
});

test('letters hidden first and then set back to plain, or given a style, are on the page', async () => {
  const sheet = styles([{}, { base: 0, letters: [hide(1)] }, { forLetters: true }, { forLetters: true, letters: [hide(1)] }]);
  const plain = entry(0x2a33, 0);
  const style = (at: number) => entry(0x4a30, word(at));
  const price = async (own: Bytes[], beside: number | Bytes[] = 0, para = 0) => {
    const doc = await open([{ runs: ['price ', ['100 ', ...own], 'net\r'], style: para }], { styles: sheet, pieces: [{ letters: 6, beside: 0 }, { letters: 4, beside }] });
    return read(doc).join();
  };
  for (const back of [plain, style(2)]) {
    assert.equal(await price([hide(1), back]), 'price 100 net');
    assert.equal(await price([hide(1)], [back]), 'price 100 net');
    assert.equal(await price([back, hide(1)]), 'price net');
    assert.equal(await price([GONE, back]), 'price net');
    assert.equal(await price([GONE], [back]), 'price net');
    assert.equal(await price([hide(0)], 0, 1), '100 ');
    assert.equal(await price([hide(0), back], 0, 1), ''); // the style of the line hides it
  }
  assert.equal(await price([hide(1)], 0x53 << 1), 'price 100 net');
  assert.equal(await price([style(3)]), 'price net');
  assert.equal(await price([style(3), plain]), 'price 100 net');
  assert.equal(await price([plain, style(3)]), 'price net');
  const [tick, mark, ...rest] = symbol(1, 0xf0fc);
  const doc = await open([{ runs: [['a', entry(0x0835, 1), entry(0x4a43, word(40)), plain, entry(0x0836, 1)], [tick, mark as Bytes, ...rest as Bytes[], plain], '\r'] }]);
  assert.deepEqual([...paragraphsOf(doc.blocks)][0].inlines.map((one) => one.kind === 'text' && [one.text, one.look]), [['a', { italic: true }], ['✓', {}]]);
});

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

test('a file in which many edits name one long list is refused, and one with a short list opens', async () => {
  const store = new Store();
  const edited = (...list: Bytes[]) => {
    const beside = [store.list(0x6646, ...list)];
    return open([says('x'.repeat(300) + '\r')], { pieces: Array.from({ length: 300 }, () => ({ letters: 1, beside })) }, store);
  };
  const bold = entry(0x0835, 1);
  await assert.rejects(edited(...Array(1300).fill(bold)), /too large/);
  const doc = await edited(...Array(30).fill(bold));
  assert.deepEqual(read(doc), ['x'.repeat(300)]);
  assert([...paragraphsOf(doc.blocks)][0].inlines.every((one) => one.kind === 'text' && one.look.bold));
});

test('letters show the signs of a font that only their style names, or say that they cannot be read', async () => {
  const sheet = styles([{}, { base: 0, letters: font(1) }, { base: 1 }, { forLetters: true, letters: font(4) }]);
  const doc = await open([{ runs: ['\u00fc', [' sent', ...font(0)], '\r'], style: 1 }, { runs: ['\u00fb', [' lost', ...font(0)], '\r'], style: 2 }], { styles: sheet });
  assert.deepEqual(read(doc), ['✓ sent', '✗ lost']);
  assert.deepEqual(doc.remarks, []);
  const odd = await open([{ runs: ['Paid ', styled('a', 3), '\r'] }], { styles: sheet });
  assert.deepEqual(read(odd), ['Paid [?]']);
  assert.match(odd.remarks.join(), /could not be read\. They stand as \[\?\]/);
});

test('a damaged style sheet, and one that goes round in circles, cost no word', async () => {
  const round = styles([{}, { base: 2, letters: [hide(1)] }, { base: 1 }]);
  assert.deepEqual(read(await open([{ runs: ['a', ['b', hide(0)], '\r'], style: 1 }, says('c\r')], { styles: round })), ['b', 'c']);
  const whole = styles([{}, { base: 0, letters: [hide(1)] }]);
  assert.deepEqual(read(await open([{ runs: ['Rent\r'], style: 1 }, says('900\r')], { styles: whole.slice(0, whole.length - 6) })), ['Rent', '900']);
});
