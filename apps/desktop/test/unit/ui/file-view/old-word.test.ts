// In an old Word file a wrong value can look right: an amount under the wrong heading, a ticked box that reads as an empty one.
// So these tests ask what stands where, and that the page says so when that is not known.
// Owns: tables, forms and symbols of .doc files. Never: a real document, or what the page looks like.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { paragraphsOf, wordsOf, type Block, type FlowDocument, type Table } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { blank, word } from './old-office-files.ts';
import { cells, entry, inFont, row, ROW_MARK, says, Store, symbol, wordFile, type Line, type NoteOf } from './old-word-files.ts';

async function open(lines: Line[], store?: { bytes: Bytes }, notes?: NoteOf[]): Promise<FlowDocument> {
  const bytes = wordFile(lines, store, { notes });
  const page = await parseOld(bytes, { name: 'a.doc', mime: '', blob: new Blob([bytes]) });
  assert(page.kind === 'word');
  return page.doc;
}
const wordsIn = (blocks: Block[]): string => [...paragraphsOf(blocks)].map(wordsOf).join('/');
const tablesIn = (blocks: Block[]): Table[] => blocks.filter((block) => block.kind === 'table');

/** Each row as the page draws it: 'first column: words', with +n for more columns and vn for more rows. */
function drawn({ rows }: Table): string[][] {
  const taken: number[] = [];
  return rows.map((one) => {
    const line: string[] = [];
    let column = 0;
    for (const cell of one.cells) {
      while (taken[column]) column++;
      line.push(`${column}${cell.across > 1 ? `+${cell.across - 1}` : ''}${cell.down > 1 ? `v${cell.down - 1}` : ''}: ${wordsIn(cell.blocks)}`);
      for (let i = 0; i < cell.across; i++) taken[column++] = cell.down;
    }
    for (let i = 0; i < taken.length; i++) taken[i] = Math.max(0, (taken[i] ?? 0) - 1);
    return line;
  });
}
const COLUMNS = /columns of a table could not be read/;
const SIGNS = /could not be read\. They stand as \[\?\]/;

test('an amount stands under its heading when a cell before it takes two columns', async () => {
  const doc = await open([
    ...row(['Date', 'Text', 'In', 'Out'], cells([0, 1000, 2000, 3000, 4000]), entry(0x3404, 1)),
    ...row(['1 May', 'Tickets', '', '24.75'], cells([0, 1000, 2000, 3000, 4000])),
    ...row(['Total', '100.00', '40.00'], cells([0, 2000, 3000, 4000])),
    says('After\r'),
  ]);
  const [table] = tablesIn(doc.blocks);
  assert.deepEqual(drawn(table), [['0: Date', '1: Text', '2: In', '3: Out'], ['0: 1 May', '1: Tickets', '2: ', '3: 24.75'], ['0+1: Total', '2: 100.00', '3: 40.00']]);
  assert.deepEqual(table.widths, [50, 50, 50, 50]);
  assert.deepEqual(table.rows.map((one) => !!one.header), [true, false, false]);
  assert.deepEqual(doc.remarks, []);
});

test('a row described in the Data stream, as Word saves it, and one of more than 255 bytes', async () => {
  const store = new Store();
  const four = [...ROW_MARK, entry(0x9602, word(0)), entry(0x9601, word(0)), entry(0x7621, 0, 4, word(900)), entry(0x7623, 1, 4, word(1000)), entry(0x7623, 0, 1, word(1000))];
  const doc = await open([
    ...row(['Date', 'Text', 'In', 'Out'], store.list(0x646b, ...four)),
    ...row(['Total', '', '100.00', '40.00'], store.list(0x646b, ...four, entry(0x5624, 0, 2))),
    ...row(['Rest', '60.00'], store.list(0x6646, ...four, entry(0x5622, 1, 3), entry(0x7623, 0, 1, word(3000)))),
  ], store);
  assert.deepEqual(drawn(tablesIn(doc.blocks)[0]), [['0: Date', '1: Text', '2: In', '3: Out'], ['0+1: Total', '2: 100.00', '3: 40.00'], ['0+2: Rest', '3: 60.00']]);
  assert.deepEqual(doc.remarks, []);

  const months = Array.from({ length: 14 }, (_, i) => `M${i + 1}`);
  const edges = Array.from({ length: 15 }, (_, i) => i * 600);
  const wide = await open([...row(months, cells(edges)), ...row(['Total', '5.00'], cells([0, 7800, 8400]))]);
  assert.deepEqual(drawn(tablesIn(wide.blocks)[0])[1], ['0+12: Total', '13: 5.00']);
  assert.deepEqual(wide.remarks, []);
});

test('a damaged row costs its table the columns, never a word or another table', async () => {
  const good = row(['Date', 'In'], cells([0, 1000, 2000]));
  const many = cells([0, 1000, 2000]);
  many[4] = 200; // more cells than any row has
  for (const bad of [many, cells([0, 1000, 2000]).slice(0, 7), cells([0, 2000, 1000]), cells([0, 1000]), cells([0, 1000, 1000])]) {
    const doc = await open([...good, ...row(['Total', '40.00'], bad), says('Between\r'), ...good, says('After\r')]);
    const [torn, whole] = tablesIn(doc.blocks);
    assert.deepEqual(drawn(torn), [['0: Date/In'], ['0: Total/40.00']]);
    assert.deepEqual(drawn(whole), [['0: Date', '1: In']]);
    assert.match(doc.remarks.join(), COLUMNS);
    assert.equal(wordsIn(doc.blocks), 'Date/In/Total/40.00/Between/Date/In/After');
  }
});

test('a file in which many rows name one long list is refused, and a long table with lines of its own opens', async () => {
  const store = new Store();
  const edges = Array.from({ length: 64 }, (_, i) => i * 100);
  const line = entry(0xd62f, 11, word(63 << 8), 15, ...Array(8).fill(1)); // the lines of all 63 cells
  const table = (count: number, ...list: Bytes[]) => Array.from({ length: count }, () => row(['x'], ...list)).flat();
  await assert.rejects(open(table(100, store.list(0x646b, ...ROW_MARK, cells(edges), ...Array(1000).fill(line))), store), /too large/);
  const doc = await open(table(400, store.list(0x646b, ...ROW_MARK, cells(edges.slice(0, 31)), ...Array(30).fill(entry(0xd62f, 11, word(30 << 8), 15, ...Array(8).fill(1))))), store);
  assert.equal(tablesIn(doc.blocks)[0].rows.length, 400);
});

test('a cell that goes on below keeps the amounts beside it in their columns', async () => {
  const three = [0, 1000, 2000, 3000];
  const doc = await open([
    ...row(['Trip', 'Train', '24.75'], cells(three, { 0: 0x60 })),
    ...row(['', 'Hotel', '80.00'], cells(three, { 0: 0x20 })),
    ...row(['Food', 'Lunch', '9.50'], cells(three)),
  ]);
  assert.deepEqual(drawn(tablesIn(doc.blocks)[0]), [['0v1: Trip', '1: Train', '2: 24.75'], ['1: Hotel', '2: 80.00'], ['0: Food', '1: Lunch', '2: 9.50']]);
  // the page ends every heading cell with the heading rows, so a heading that goes on below is drawn as an ordinary row
  const head = await open([
    ...row(['Trip', 'What', 'Price'], cells(three, { 0: 0x60 }), entry(0x3404, 1)),
    ...row(['', 'Hotel', '80.00'], cells(three, { 0: 0x20 })),
  ]);
  assert.deepEqual(tablesIn(head.blocks)[0].rows.map((one) => !!one.header), [false, false]);
});

test('a box shows whether it is ticked, a choice shows what was chosen', async () => {
  const store = new Store();
  const doc = await open([
    { runs: ['Married: ', ...store.form(1), ' yes ', ...store.form(0), ' no\r'] },
    { runs: ['Untouched: ', ...store.form(25, 1), ' news ', ...store.form(25, 0), ' calls\r'] },
    { runs: ['Tax class: ', ...store.form(2, 0, ['one', 'two', 'three']), ', state: ', ...store.form(25, 1, ['North', 'South']), '\r'] },
    { runs: ['Name: \x13 FORMTEXT ', ['\x01', entry(0x0855, 1)], '\x14Robin\x15.\r'] },
  ], store);
  assert.equal(wordsIn(doc.blocks), 'Married: ☒ yes ☐ no/Untouched: ☒ news ☐ calls/Tax class: three, state: South/Name: Robin.');
  assert.deepEqual(doc.remarks, []);
});

test('a box or a choice that cannot be read says so instead of vanishing', async () => {
  const store = new Store();
  const lines = [
    { runs: ['Married: ', ...store.form(1), ' yes\r'] },
    { runs: ['Tax class: ', ...store.form(7, 0, ['one', 'two']), '\r'] }, // the eighth of two
  ];
  const whole = await open(lines, store);
  assert.equal(wordsIn(whole.blocks), 'Married: ☒ yes/Tax class: [?]');
  assert.match(whole.remarks.join(), SIGNS);
  for (const data of [undefined, { bytes: store.bytes.slice(0, 60) }, { bytes: blank(store.bytes.length) }]) {
    const doc = await open(lines, data);
    assert.equal(wordsIn(doc.blocks), 'Married: [?] yes/Tax class: [?]');
    assert.match(doc.remarks.join(), SIGNS);
  }
});

test('a symbol put in by hand and letters typed in a symbol font read as what they show', async () => {
  const doc = await open([
    { runs: ['Paid: ', symbol(1, 0xf0fe), ' yes, late: ', symbol(1, 0xf0a8), ' no (or both)\r'] },
    { runs: [inFont(1, '\u00fc'), ' packed, ', inFont(1, '\uf0fb'), ' lost, ', inFont(2, 'm'), 'm, 20 ', symbol(2, 0xf0b0), 'C\r'] },
    { runs: ['\uf0b7 a list\r'] },
    { runs: ['Name: ', ['<', entry(0x0855, 1)], 'Anna', ['>', entry(0x0855, 1)], ', 3 < 4\r'] },
  ]);
  assert.equal(wordsIn(doc.blocks), 'Paid: ☑ yes, late: ◻ no (or both)/✓ packed, ✗ lost, μm, 20 °C/• a list/Name: Anna, 3 < 4');
  assert.deepEqual(doc.remarks, []);
});

test('hidden words stay hidden, also where only the style says otherwise', async () => {
  const doc = await open([{ runs: ['a', ['b', entry(0x083c, 1)], ['c', entry(0x083c, 0x81)], ['d', entry(0x083c, 0x80)], ['e', entry(0x083c, 0)], '\r'] }]);
  assert.equal(wordsIn(doc.blocks), 'ade');
});

test('a field that never ends hides nothing behind it', async () => {
  const doc = await open([{ runs: ['Page \x13 PAGE \x142\x15, \x13 REF Annex\r'] }, says('Rent 900.00\r'), { runs: ['Date \x13 DATE \x141 May\r'] }, says('Thanks\r')]);
  assert.equal(wordsIn(doc.blocks), 'Page 2,  REF Annex/Rent 900.00/Date 1 May/Thanks');
});
