// What somebody hid or took out of an old Word file still stands in it. Shown, it can be the price nobody should see; a word left out
// by mistake can be the "not" of a clause. Whether a letter is on the page is said beside it, by its styles, or for a whole piece.
// Owns: which letters of a .doc file the page shows, and which look and sign a style or a piece gives them. Never: numbers of lists or notes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type FlowDocument } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { word } from './old-office-files.ts';
import { entry, says, Store, wordFile, type Extras, type Line, type Run } from './old-word-files.ts';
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
