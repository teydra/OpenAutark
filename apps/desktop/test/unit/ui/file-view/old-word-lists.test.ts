// In a contract "4.2" carries meaning, and an old Word file never says it: it only says how to count. A wrong number is worse than none.
// Owns: the numbers and bullets of .doc files. Never: how a number is drawn, or the lists of a docx (word.test.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type FlowDocument } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { blank } from './old-office-files.ts';
import { entry, says, wordFile, type Extras, type Line } from './old-word-files.ts';
import { inList, lists, styles, type Tables } from './old-word-list-files.ts';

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
