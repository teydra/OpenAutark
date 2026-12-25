// In a contract "4.2" carries meaning, and an old Word file never says it: it only says how to count. A wrong number is worse than none.
// Owns: the numbers and bullets of .doc files. Never: how a number is drawn, or the lists of a docx (word.test.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type FlowDocument } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { blank, word } from './old-office-files.ts';
import { cells, entry, inFont, row, says, wordFile, type Extras, type Line } from './old-word-files.ts';
import { indent, inList, lists, styles, type Tables } from './old-word-list-files.ts';

async function open(lines: Line[], tables: Tables & Extras, sheet?: Bytes): Promise<FlowDocument> {
  const bytes = wordFile(lines, undefined, { ...tables, styles: sheet });
  const page = await parseOld(bytes, { name: 'a.doc', mime: '', blob: new Blob([bytes]) });
  assert(page.kind === 'word');
  return page.doc;
}
/** Each paragraph: its number, then a bar and its words. */
const read = (doc: FlowDocument): string[] => [...paragraphsOf(doc.blocks)].map((line) => `${line.mark?.text ?? ''}|${wordsOf({ ...line, mark: undefined })}`);
const item = (text: string, at: number, depth = 0, ...more: Bytes[]): Line => ({ runs: [`${text}\r`], list: [...inList(at, depth), ...more] });
const NUMBERS = /numbers of its lists could not be read/;
const CLAUSES = [{ text: '\0.' }, { text: '\0.\x01' }, { text: '\x02)', style: 4 }];

test('clauses count by level, start again below a new one, and other text does not disturb them', async () => {
  const doc = await open([
    item('Rent', 1), item('Amount', 1, 1), item('cold', 1, 2), item('warm', 1, 2), item('Due', 1, 1), item('cash', 1, 2),
    says('Between them\r'), item('Term', 1), item('Notice', 1, 1),
  ], lists([CLAUSES], [{ pattern: 0 }]));
  assert.deepEqual(read(doc), ['1.|Rent', '1.1|Amount', 'a)|cold', 'b)|warm', '1.2|Due', 'a)|cash', '|Between them', '2.|Term', '2.1|Notice']);
  assert.deepEqual(doc.remarks, []);
});

test('lists of one pattern go on counting together, unless one says where it starts', async () => {
  const doc = await open([item('a', 1), item('b', 1), item('c', 2), item('d', 3), item('e', 3), item('f', 4), item('g', 5)],
    lists([[{ text: '\0.' }], [{ text: '(\0)', start: 5, style: 1 }]],
      [{ pattern: 0 }, { pattern: 0 }, { pattern: 0, own: [{ depth: 0, start: 7 }] }, { pattern: 1 }, { pattern: 0, own: [{ depth: 0, level: { text: '\0:', start: 1 } }] }]));
  assert.deepEqual(read(doc), ['1.|a', '2.|b', '3.|c', '7.|d', '8.|e', '(V)|f', '9:|g']);
});

test('a level that never starts again, and a legal one with plain digits under a Roman article, where a zero in front stays', async () => {
  const doc = await open([item('a', 1), item('b', 1, 1), item('c', 1), item('d', 1, 1), item('e', 2), item('f', 2), item('g', 2, 1), item('h', 2, 2)],
    lists([[{ text: '\0.' }, { text: '§ \x01', restart: 0 }], [{ text: 'Article \0', style: 1 }, { text: '\0.\x01', legal: true }, { text: 'Sect \0.\x02', style: 22, legal: true }]], [{ pattern: 0 }, { pattern: 1 }]));
  assert.deepEqual(read(doc), ['1.|a', '§ 1|b', '2.|c', '§ 2|d', 'Article I|e', 'Article II|f', '2.1|g', 'Sect 2.01|h']);
});

test('a bullet shows what its font draws, and the look and the indent of its level', async () => {
  const font = (at: number) => [entry(0x4a4f, word(at)), entry(0x4a51, word(at))];
  const sign = (text: string, at?: number) => [{ text, style: 23, letters: at === undefined ? [] : font(at), para: indent(720, -360) }];
  const doc = await open([item('dot', 1), item('tick', 2), item('ring', 3), item('odd', 4), { runs: [inFont(1, '\u00fc'), ' typed\r'] }],
    lists([sign('\uf0b7', 2), sign('\uf0fc', 1), sign('o'), sign('\uf0fe', 3)], [0, 1, 2, 3].map((pattern) => ({ pattern }))));
  const [dot, tick, ring, odd] = read(doc);
  assert.deepEqual([dot, tick, ring], ['•|dot', '✓|tick', '○|ring']);
  assert.equal(odd.slice(1), '|odd');
  assert.doesNotMatch(odd, /[\ue000-\uf8ff]/);
  const [first] = paragraphsOf(doc.blocks);
  assert.deepEqual([first.indent, first.first], [36, -18]);
});

test('a heading has its number from its style, also from one that is based on it', async () => {
  const sheet = styles([{}, { base: 0, list: inList(1) }, { base: 0, list: inList(1, 1) }, undefined, { base: 2 }]);
  const styled = (text: string, style: number, ...list: Bytes[]): Line => ({ runs: [`${text}\r`], style, list });
  const doc = await open([styled('Rent', 1), styled('Amount', 2), styled('Due', 4), styled('Annex', 1, ...inList(0)), styled('Plain', 0), styled('Term', 1), styled('Deeper', 1, entry(0x260a, 1))],
    lists([CLAUSES], [{ pattern: 0 }]), sheet);
  assert.deepEqual(read(doc), ['1.|Rent', '1.1|Amount', '1.2|Due', '|Annex', '|Plain', '2.|Term', '2.1|Deeper']);
  assert.equal([...paragraphsOf(doc.blocks)][0].level, 1);
});

test('in no list, and in one with an indent of its own', async () => {
  const doc = await open([item('a', 1), item('b', -0x7ff), item('c', 0), item('d', -1, 0, ...indent(1440, 0)), item('e', 1), item('f', 9)],
    lists([[{ text: '\0.', para: indent(720, -360) }]], [{ pattern: 0 }]), styles([{}]));
  assert.deepEqual(read(doc), ['1.|a', '|b', '|c', '2.|d', '3.|e', '|f']);
  assert.deepEqual([...paragraphsOf(doc.blocks)].map((line) => line.indent ?? 0), [36, 0, 0, 72, 36, 0]);
});

test('an empty numbered cell has its number, a row has none, and a page may end inside a paragraph', async () => {
  const [first, words, end] = row(['', 'Train'], cells([0, 1000, 4000]));
  const numbered = (line: Line): Line => ({ ...line, list: [...line.list!, ...inList(1)] });
  const hidden: Line = { runs: [['gone\r', entry(0x0800, 1)]], list: inList(1) };
  const doc = await open([numbered(first), words, numbered(end), numbered(first), words, numbered(end), item('one\fand on', 1), item('\f', 1), hidden, item('last', 1)], lists([[{ text: '\0.' }]], [{ pattern: 0 }]));
  const marks = [...paragraphsOf(doc.blocks)].flatMap((line) => line.mark?.text ?? []);
  assert.deepEqual(marks, ['1.', '2.', '3.', '4.', '5.']);
  assert(read(doc).includes('5.|last'));
});

test('lines that say nothing of their own each have a number, when their style or an edit puts them in a list', async () => {
  const tables = lists([CLAUSES], [{ pattern: 0 }]);
  const plain = [says('a\r'), says('b\r'), says('c\r'), says('d\r')];
  assert.deepEqual(read(await open(plain, tables, styles([{ list: inList(1) }]))), ['1.|a', '2.|b', '3.|c', '4.|d']);
  assert.deepEqual(read(await open(plain, { ...tables, pieces: [{ letters: 6, beside: inList(1) }] })), ['1.|a', '2.|b', '3.|c', '|d']);
  // a page that ends inside a line does not make two of it, and the line behind the end of a section is one of its own
  const ends = await open([says('a\r'), says('b\fand on\r'), says('c\r'), says('d\f'), says('e\r')], tables, styles([{ list: inList(1) }]));
  assert.deepEqual(read(ends), ['1.|a', '2.|b', '|and on', '3.|c', '4.|d', '5.|e']);
});

test('an edit that gives a line a style takes its own list and indent away, and what it says after that holds', async () => {
  const tables = lists([CLAUSES, [{ text: '(\0)', style: 4 }]], [{ pattern: 0 }, { pattern: 1 }]);
  const sheet = styles([{}, { base: 0, list: inList(1) }, { base: 0 }]);
  const style = (at: number) => entry(0x4600, word(at));
  const edited = async (line: Line, ...beside: Bytes[]) => {
    const doc = await open([says('a\r'), line, says('c\r')], { ...tables, pieces: [{ letters: 2, beside: 0 }, { letters: 2, beside }] }, sheet);
    return [read(doc)[1], [...paragraphsOf(doc.blocks)][1].indent ?? 0];
  };
  const listed = item('b', 2, 0, ...indent(720, 0));
  assert.deepEqual(await edited(listed), ['(a)|b', 36]);
  assert.deepEqual(await edited(listed, style(2)), ['|b', 0]);
  assert.deepEqual(await edited(listed, style(1)), ['1.|b', 0]);
  assert.deepEqual(await edited(item('b', 0), style(1)), ['1.|b', 0]);
  assert.deepEqual(await edited(listed, style(2), ...inList(1), ...indent(1440, 0)), ['1.|b', 72]);
  assert.deepEqual(await edited(listed, ...inList(1), style(2)), ['|b', 0]);
});

test('a numbered line whose end was typed later is one line with one number', async () => {
  const doc = await open([item('a\fc', 1), item('b', 1), says('end\r')], { ...lists([CLAUSES], [{ pattern: 0 }]), pieces: [
    { letters: 2, beside: 0 }, { letters: 2, beside: 0, from: 4 }, { letters: 2, beside: 0, from: 2 }] });
  assert.deepEqual(read(doc), ['1.|a', '|b', '2.|c', '|end']);
});

test('a clause taken out takes its number with it, and two joined by a change have one', async () => {
  const gone = entry(0x0800, 1);
  const tables = lists([CLAUSES], [{ pattern: 0 }]);
  const clause = (...runs: Line['runs']): Line => ({ runs, list: inList(1) });
  // a tab, a line break, a hyphen and the mark of a page in it do not keep it on the page
  for (const inside of ['\t', '\x0b', '\x1e', '\x1f', '\x0e']) {
    assert.deepEqual(read(await open([item('A', 1), clause([`B${inside}\r`, gone]), item('C', 1)], tables)), ['1.|A', '2.|C']);
    assert.deepEqual(read(await open([item('A', 1), clause([`B${inside}\r`, entry(0x083c, 1)]), item('C', 1)], tables)), ['1.|A', '2.|C']);
  }
  assert.deepEqual(read(await open([clause('A', [' \r', gone]), item('B', 1), item('C', 1)], tables)), ['1.|AB', '2.|C']);
  assert.deepEqual(read(await open([clause('A', ['\r', gone]), clause(['B', gone], '\r'), item('C', 1)], tables)), ['1.|A', '2.|C']);
});

test('a list named beside a whole piece, and one that goes * † ‡ §', async () => {
  const tables = lists([CLAUSES, [{ text: '\0', style: 9 }]], [{ pattern: 0 }, { pattern: 1 }]);
  const doc = await open([says('A\r'), says('B\r'), ...Array.from({ length: 5 }, () => item('C', 2)), says('D\r')], { ...tables, pieces: [{ letters: 2, beside: inList(1) }, { letters: 2, beside: [...inList(1), entry(0x260a, 1)] }] });
  assert.deepEqual(read(doc), ['1.|A', '1.1|B', '*|C', '†|C', '‡|C', '§|C', '**|C', '|D']);
});

test('a list mark that is not known stands as a dot, and the page says so once it is there', async () => {
  const tick = [{ text: '\uf061', style: 23, letters: [entry(0x4a4f, word(4)), entry(0x4a51, word(4))] }];
  const tables = lists([tick, CLAUSES], [{ pattern: 0 }, { pattern: 1 }]);
  const doc = await open([item('allowed', 1)], tables);
  assert.deepEqual(read(doc), ['•|allowed']);
  assert.match(doc.remarks.join(), /marks of its lists could not be read\. They stand as a dot/);
  assert.deepEqual((await open([item('Rent', 2)], tables)).remarks, []);
});

test('a mark is never longer than a line', async () => {
  const doc = await open(Array.from({ length: 30 }, (_, i) => item(`${i}`, 1)), lists([[{ text: '\0'.repeat(200), style: 4, start: 700 }]], [{ pattern: 0 }]));
  assert(read(doc).every((line, i) => line.endsWith(`|${i}`) && line.length > 100 && line.length < 300));
});

test('damaged lists cost the numbers, never a word, and the page says so', async () => {
  const lines = [item('Rent', 1), item('Amount', 1, 1)];
  const whole = lists([CLAUSES], [{ pattern: 0 }]);
  const wrong = whole.patterns.slice();
  wrong[0] = 9; // nine patterns where one stands
  const many = whole.lists.slice();
  many[1] = 200;
  for (const tables of [{ ...whole, patterns: wrong }, { ...whole, lists: many }, { ...whole, levels: whole.levels.slice(0, 40) }]) {
    const doc = await open(lines, tables);
    assert.deepEqual(read(doc), ['|Rent', '|Amount']);
    assert.match(doc.remarks.join(), NUMBERS);
  }
  const plain = await open([says('Rent\r')], { patterns: blank(0), levels: blank(0), lists: blank(0) }, styles([{}, {}]).slice(0, 40));
  assert.deepEqual(plain.remarks, []); // a file without lists misses nothing
});
