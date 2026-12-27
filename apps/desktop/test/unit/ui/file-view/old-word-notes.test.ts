// The number of a footnote stands nowhere in an old Word file, and "see note 3" in a contract has to lead to the third one Word shows.
// Owns: the marks of footnotes and endnotes in .doc files, and which of them are left out. Never: how a note is drawn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type FlowDocument } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { blank, word } from './old-office-files.ts';
import { entry, says, symbol, wordFile, type Extras, type Line, type NoteOf, type Run } from './old-word-files.ts';

async function open(lines: Line[], extras: Extras): Promise<FlowDocument> {
  const bytes = wordFile(lines, undefined, extras);
  const page = await parseOld(bytes, { name: 'a.doc', mime: '', blob: new Blob([bytes]) });
  assert(page.kind === 'word');
  return page.doc;
}
const SIGN = entry(0x0855, 1);
const mark = (...list: Bytes[]): Run => ['\x02', SIGN, ...list];
const counted = (at: number, text: string): NoteOf => ({ at, counted: true, line: { runs: [mark(), ` ${text}\r`] } });
/** Each note below the text: its mark, then a bar and its words. */
const below = (doc: FlowDocument): string[] => doc.notes.map((one) => `${one.mark}|${[...paragraphsOf(one.blocks)].map(wordsOf).join('/').trim()}`);
/** The text with the mark of each note in its place. */
const page = (doc: FlowDocument): string[] => [...paragraphsOf(doc.blocks)].map((line) => line.inlines.map((one) => (one.kind === 'text' ? one.text : one.kind === 'note' ? `{${doc.notes[one.note].mark}}` : one.kind)).join(''));
/** `count` marks in one paragraph: where each stands, and a note for it. */
const some = (from: number, count: number): NoteOf[] => Array.from({ length: count }, (_, i) => counted(from + i, 'n'));
const marks = (count: number, end = '\r'): Line => ({ runs: [...Array.from({ length: count }, () => mark()), end] });

test('a note whose place was taken out or is hidden is neither listed nor counted', async () => {
  for (const out of [entry(0x0800, 1), entry(0x083c, 1)]) {
    const doc = await open([{ runs: ['Pay now', mark(out), ' or later', mark(), '\r'] }], { notes: [counted(7, 'Within 5 days.'), counted(17, 'Within 30 days.')] });
    assert.deepEqual([page(doc), below(doc)], [['Pay now or later{1}'], ['1|Within 30 days.']]);
    const own = await open([{ runs: ['Rent', ['*', out], ' and heat', mark(), '\r'] }], { notes: [{ at: 4, counted: false, line: says('* cold\r') }, counted(14, 'paid')] });
    assert.deepEqual([page(own), below(own)], [['Rent and heat{1}'], ['1|paid']]);
  }
});

test('a mark of its own may have several letters, and it takes none from the words of the note', async () => {
  const own = (text: string, note: string) => open([{ runs: [`Rent${text} due\r`] }], { notes: [{ at: 4, counted: false, line: says(`${note}\r`) }] });
  const read = async (text: string, note: string) => { const doc = await own(text, note); return [...page(doc), ...below(doc)]; };
  assert.deepEqual(await read('10', '10 cold'), ['Rent{10} due', '10|cold']);
  assert.deepEqual(await read('**', '** cold'), ['Rent{**} due', '**|cold']);
  assert.deepEqual(await read('*', '* cold'), ['Rent{*} due', '*|cold']);
  assert.deepEqual(await read('a', 'apples are cheap'), ['Rent{a} due', 'a|apples are cheap']);
  assert.deepEqual(await read('a', 'a) apples'), ['Rent{a} due', 'a|) apples']);
  const sign = await open([{ runs: ['Rent', symbol(2, 0xf0a7), '\r'] }], { notes: [{ at: 4, counted: false, line: { runs: [symbol(2, 0xf0a7), ' cold\r'] } }] });
  assert.deepEqual([...page(sign), ...below(sign)], ['Rent{♣}', '♣|cold']);
});

test('endnotes go i, ii, iii beside footnotes that go 1, 2, 3', async () => {
  const doc = await open([marks(5)], { notes: [counted(0, 'a'), counted(3, 'b')], ends: [counted(1, 'c'), counted(2, 'd'), counted(4, 'e')] });
  assert.deepEqual(page(doc), ['{1}{i}{ii}{2}{iii}']);
  assert.deepEqual(below(doc), ['1|a', '2|b', 'i|c', 'ii|d', 'iii|e']);
  assert.deepEqual(doc.notes.map((one) => one.kind), ['foot', 'foot', 'end', 'end', 'end']);
});

test('a section says how its notes are counted, and where they begin anew', async () => {
  const sections = [
    { end: 3, list: [entry(0x5040, word(2)), entry(0x503f, word(5))] }, // from v
    { end: 6, list: [entry(0x303c, 0), entry(0x503f, word(9))] }, // goes on: its first note is the third, and eight are added
    { end: 9, list: [entry(0x5040, word(9)), entry(0x303c, 1), entry(0x5042, word(0)), entry(0x303e, 1)] },
    { end: 12, list: [entry(0x303c, 1)] },
  ];
  const doc = await open([marks(2, '\f'), marks(2, '\f'), marks(2, '\f'), marks(2)], { version: 0x101, sections, notes: [0, 1, 3, 4, 6, 7, 9].flatMap((at) => some(at, 1)), ends: some(10, 1) });
  assert.deepEqual(page(doc).filter(Boolean), ['{v}{vi}', '{11}{12}', '{*}{†}', '{1}{i}']);
});

test('the first number of a section moves only its own notes, and only where the count goes on', async () => {
  const read = async (first: Bytes[], second: Bytes[], kind: 'notes' | 'ends' = 'notes') => {
    const sections = [{ end: 3, list: first }, { end: 6, list: second }];
    return page(await open([marks(2, '\f'), marks(2)], { version: 0x101, sections, [kind]: [...some(0, 2), ...some(3, 2)] })).filter(Boolean);
  };
  const from = (number: number) => entry(0x503f, word(number));
  assert.deepEqual(await read([], []), ['{1}{2}', '{3}{4}']);
  assert.deepEqual(await read([from(5)], [from(5)]), ['{5}{6}', '{7}{8}']);
  assert.deepEqual(await read([], [from(6)]), ['{1}{2}', '{8}{9}']);
  assert.deepEqual(await read([from(5)], []), ['{5}{6}', '{3}{4}']);
  assert.deepEqual(await read([], [entry(0x5041, word(6))], 'ends'), ['{i}{ii}', '{viii}{ix}']);
  assert.deepEqual(await read([from(5), entry(0x303c, 1)], [entry(0x303c, 1), from(6)]), ['{1}{2}', '{1}{2}']);
  assert.deepEqual(await read([from(5), entry(0x303c, 2)], [entry(0x303c, 2), from(5)]), ['{1}{2}', '{3}{4}']); // each page: counted through
});

test('up to Word 2000 the settings of the whole document say it', async () => {
  const settings = blank(500);
  settings.set(word(3 << 2), 2); // footnotes from 3 on
  settings.set(word(1 << 2 | 1), 52); // endnotes from 1 on, anew in each section
  settings.set(word(4), 492);
  settings.set(word(0), 494);
  const sections = [{ end: 5, list: [entry(0x5040, word(1))] }, { end: 10, list: [] }];
  const doc = await open([marks(4, '\f'), marks(4)], { settings, sections, notes: [...some(0, 2), ...some(5, 2)], ends: [...some(2, 2), ...some(7, 2)] });
  assert.deepEqual(page(doc), ['{c}{d}{1}{2}', '{e}{f}{1}{2}']);
});

test('damaged settings and sections leave the usual numbers', async () => {
  const notes = some(0, 2);
  const ends = some(2, 1);
  const usual = ['{1}{2}{i}'];
  assert.deepEqual(page(await open([marks(3)], { notes, ends, settings: blank(20) })), usual);
  assert.deepEqual(page(await open([marks(3)], { notes, ends, version: 0x101, sections: [{ end: 4, list: [entry(0x5040, word(77)), entry(0x5042, word(23)), Uint8Array.of(0x3f)] }] })), ['{1}{2}{1}']);
  assert.deepEqual(page(await open([marks(3)], { notes, ends, version: 0x101 })), usual);
});
