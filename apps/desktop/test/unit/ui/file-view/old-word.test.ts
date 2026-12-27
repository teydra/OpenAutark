// In an old Word file a wrong value can look right: an amount under the wrong heading, a ticked box that reads as an empty one.
// So these tests ask what stands where, and that the page says so when that is not known.
// Owns: tables, forms and symbols of .doc files. Never: a real document, or what the page looks like.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { isLayout } from '../../../../src/ui/workspace/file-view/word/looks.ts';
import { paragraphsOf, wordsOf, WORD_LIMITS, type Block, type FlowDocument, type Table } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { blank, num, word } from './old-office-files.ts';
import { cells, entry, inFont, innerRow, row, ROW_MARK, says, Store, symbol, wordFile, type Line, type NoteOf } from './old-word-files.ts';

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

test('cells joined by a mark, a row that begins further in, and edges a hair apart', async () => {
  const doc = await open([
    ...row(['Date', 'Text', 'In', 'Out'], cells([0, 1000, 2000, 3000, 4000])),
    ...row(['Total', '', '100.00', '40.00'], cells([0, 1008, 2005, 2995, 4000], { 1: 1 })),
    ...row(['7.00', '9.00'], cells([2000, 3000, 4000])),
  ]);
  assert.deepEqual(drawn(tablesIn(doc.blocks)[0]).slice(1), [['0+1: Total', '2: 100.00', '3: 40.00'], ['0+1: ', '2: 7.00', '3: 9.00']]);
  // a real column can be as narrow as that hair: no cell may vanish
  const thin = await open([...row(['a', 'b', 'c'], cells([0, 1000, 1010, 2000])), ...row(['d', 'e'], cells([0, 1000, 2000]))]);
  assert.deepEqual(drawn(tablesIn(thin.blocks)[0]), [['0: a', '1: b', '2: c'], ['0: d', '1+1: e']]);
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

test('a list that leads nowhere, in circles or to a stream wiped clean: the row on the page counts, if there is one', async () => {
  const whole = cells([0, 2000, 3000, 4000]);
  const first = row(['Date', 'Text', 'In', 'Out'], cells([0, 1000, 2000, 3000, 4000]));
  const circle = new Store();
  const again = circle.list(0x646b, entry(0x646b, num(16)));
  for (const [lead, store] of [[entry(0x646b, num(9_000_000)), new Store()], [entry(0x646b, num(0)), { bytes: blank(4096) }], [entry(0x646b, num(16)), undefined], [again, circle]] as const) {
    const both = await open([...first, ...row(['Total', '100.00', '40.00'], lead, whole)], store);
    assert.deepEqual(drawn(tablesIn(both.blocks)[0])[1], ['0+1: Total', '2: 100.00', '3: 40.00']);
    assert.deepEqual(both.remarks, []);
    const none = await open([...first, ...row(['Total', '100.00', '40.00'], lead)], store);
    assert.deepEqual(drawn(tablesIn(none.blocks)[0]), [['0: Date/Text/In/Out'], ['0: Total/100.00/40.00']]);
    assert.match(none.remarks.join(), COLUMNS);
  }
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

/** The lines each cell shows: top, right, bottom, left, as 'width style colour' or '-'. */
const linesIn = ({ rows }: Table): string[][] => rows.map((one) => one.cells.map(({ edges }) => (['top', 'right', 'bottom', 'left'] as const)
  .map((side) => { const line = edges?.[side]; return line ? `${line.width} ${line.style} ${line.colour}` : '-'; }).join(', ')));

test('a table with drawn lines stays a table on a phone, also when a cell is full of text', async () => {
  const long = 'What was agreed about the garden. '.repeat(8);
  const two = [0, 3000, 4000];
  const line = (thick: number, kind: number, ...colour: number[]) => Uint8Array.of(...colour, thick, kind, 0, 0);
  const thin = line(4, 1, 0, 0, 0, 255);
  const outer = line(12, 1, 0x20, 0x40, 0x60, 0);
  const newer = entry(0xd613, 48, outer, outer, outer, outer, thin, thin);
  const older = entry(0xd605, 24, ...Array.from({ length: 6 }, () => Uint8Array.of(8, 1, 6, 0)));
  const read = async (...list: Bytes[]) => tablesIn((await open([...row([long, 'In'], cells(two), ...list), ...row(['Total', '40.00'], cells(two), ...list)])).blocks)[0];

  const plain = await read();
  assert.deepEqual(linesIn(plain).flat(), ['-, -, -, -', '-, -, -, -', '-, -, -, -', '-, -, -, -']);
  assert.equal(isLayout(plain.rows), true);

  const rim = '1.5 solid #204060';
  const inner = '0.5 solid #000000';
  const drawnTable = await read(older, newer);
  assert.deepEqual(linesIn(drawnTable), [[`${rim}, ${inner}, ${inner}, ${rim}`, `${rim}, ${rim}, ${inner}, ${inner}`], [`${inner}, ${inner}, ${rim}, ${rim}`, `${inner}, ${rim}, ${rim}, ${inner}`]]);
  assert.equal(isLayout(drawnTable.rows), false);
  assert.equal(linesIn(await read(older))[0][0], Array(4).fill('1 solid #ff0000').join(', '));

  // one cell for itself: a double line below, and the line on its right taken away
  const gone = new Uint8Array(8).fill(255);
  const own = await read(newer, entry(0xd62f, 11, 0, 1, 4, line(4, 3, 0, 0, 0, 255)), entry(0xd62f, 11, 0, 1, 8, gone));
  assert.equal(linesIn(own)[0][0], `${rim}, -, 2.25 double #000000, ${rim}`);
  assert.equal(linesIn(own)[0][1], `${rim}, ${rim}, ${inner}, ${inner}`);

  // cut short or for cells that are not there: the lines go, the table stays
  for (const bad of [entry(0xd613, 5, outer.subarray(0, 5)), entry(0xd62f, 3, 0, 1, 15), entry(0xd62f, 11, 40, 90, 15, outer), entry(0xd620, 7, 0, 2, 15, Uint8Array.of(4, 200, 0, 0))]) {
    const table = await read(bad);
    assert.deepEqual(drawn(table)[1], ['0: Total', '1: 40.00']);
    assert.equal(table.rows.flatMap((one) => one.cells).some((cell) => cell.edges), false);
  }
});

test('a merged cell has the lines of all the cells it is made of', async () => {
  const three = [0, 1000, 2000, 3000];
  const around = entry(0xd605, 24, ...[16, 8, 24, 8, 4, 4].map((thick) => Uint8Array.of(thick, 1, 1, 0)));
  const doc = await open([
    ...row(['Trip', 'Train', '24.75'], cells(three, { 0: 0x60 }), around),
    ...row(['', 'Sum', ''], cells(three, { 0: 0x20, 2: 1 }), around),
  ]);
  const line = (width: number) => `${width} solid #000000`;
  assert.deepEqual(linesIn(tablesIn(doc.blocks)[0]), [
    [[2, 0.5, 3, 1].map(line).join(', '), [2, 0.5, 0.5, 0.5].map(line).join(', '), [2, 1, 0.5, 0.5].map(line).join(', ')],
    [[0.5, 1, 3, 0.5].map(line).join(', ')],
  ]);
});

test('a table inside a cell has rows and columns of its own', async () => {
  const [name, mark] = row([''], cells([0, 1000, 5000]));
  const doc = await open([
    { ...name, runs: ['Costs\x07'] },
    ...innerRow(['Text', 'In', 'Out'], cells([0, 1000, 2000, 3000])),
    ...innerRow(['Total', '40.00'], cells([0, 2000, 3000])),
    { ...name, runs: ['\x07'] }, mark,
    says('After\r'),
  ]);
  const [outer] = tablesIn(doc.blocks);
  assert.equal(doc.blocks.length, 2);
  assert.equal(outer.rows[0].cells.length, 2);
  assert.deepEqual(outer.rows[0].cells[1].blocks.map((block) => block.kind), ['table']);
  assert.deepEqual(drawn(tablesIn(outer.rows[0].cells[1].blocks)[0]), [['0: Text', '1: In', '2: Out'], ['0+1: Total', '2: 40.00']]);
  assert.deepEqual(doc.remarks, []);
});

test('rows with ever new edges begin a new table before the page runs out of columns', async () => {
  const doc = await open(Array.from({ length: 100 }, (_, i) => row([`a${i}`, `b${i}`], cells([0, 1000 + 50 * i, 9000]))).flat());
  const tables = tablesIn(doc.blocks);
  assert(tables.length > 1 && tables.every((table) => table.widths.length <= WORD_LIMITS.columns));
  assert.deepEqual(tables.flatMap(({ rows }) => rows.map((one) => one.cells.length)), Array(100).fill(2));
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

test('a choice has at most 25 entries of 255 letters: what goes beyond that is not read as one', async () => {
  const store = new Store();
  const many = (count: number, letters = 3) => Array.from({ length: count }, (_, i) => `${i + 1}`.padEnd(letters, '.'));
  const doc = await open([{ runs: [...store.form(25, 24, many(25, 255)), ' ', ...store.form(25, 25, many(26)), ' ', ...store.form(0, 0, many(2, 256)), '\r'] }], store);
  assert.equal(wordsIn(doc.blocks), `${'25'.padEnd(255, '.')} [?] [?]`);
  assert.match(doc.remarks.join(), SIGNS);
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

test('a symbol that is not marked as a sign is one too, and a typed bracket stays a bracket', async () => {
  const doc = await open([{ runs: ['15 ', symbol(2, 0xf06d, false), 'g/mL (at 20 ', symbol(2, 0xf0b0, false), 'C)\r'] }]);
  assert.equal(wordsIn(doc.blocks), '15 μg/mL (at 20 °C)');
});

test('letters of a sign font show their sign or say that it is not known', async () => {
  const doc = await open([
    { runs: [inFont(4, 'a'), ' done, ', symbol(4, 0xf061), ' seen, ', symbol(1, 0xf0ff), ' sent, ', inFont(1, '\u00ff'), ' kept\r'] },
    { runs: [inFont(5, 'm'), 'm and ', symbol(5, 0xf06d), 'g, ', inFont(3, '12345'), '\r'] }, // the bars of an article number are read as its digits
  ]);
  assert.equal(wordsIn(doc.blocks), '[?] done, [?] seen, [?] sent, [?] kept/μm and μg, 12345');
  assert.match(doc.remarks.join(), SIGNS);
});

test('a file full of signs nobody knows shows its beginning', async () => {
  const doc = await open([{ runs: [inFont(4, 'a'.repeat(500_000)), '\r'] }]);
  assert.equal(wordsIn(doc.blocks), '[?]'.repeat(399_999)); // the stretch they stand in counts too
  assert.equal(doc.cut, true);
});

test('brackets in a sentence marked as a sign are brackets', async () => {
  const sign = entry(0x0855, 1);
  const doc = await open([{ runs: [['Rent (cold) < 900 >', sign], ' and ', ['(see (2))', sign, entry(0x6a09, word(2), word(0xf06d))], '\r'] }]);
  assert.equal(wordsIn(doc.blocks), 'Rent (cold) < 900 > and (see (2))');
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

test('a file full of fields that never end is refused', async () => {
  await assert.rejects(open([says(`${'\x13'.repeat(400_001)}\r`)]), /too large/);
});

test('a footnote with a mark of its own keeps it, and only the others are counted', async () => {
  const note = (text: string): Line => ({ runs: [['\x02', entry(0x0855, 1)], ` ${text}\r`] });
  const doc = await open([{ runs: ['Rent', ['\x02', entry(0x0855, 1)], ' and heating* in', symbol(2, 0xf0a7), ' May', ['\x02', entry(0x0855, 1)], '\r'] }], undefined, [
    { at: 4, counted: true, line: note('cold') }, { at: 17, counted: false, line: says('* on account\r') },
    { at: 21, counted: false, line: { runs: [symbol(2, 0xf0a7), ' a month\r'] } }, { at: 26, counted: true, line: note('paid') },
  ]);
  assert.deepEqual(doc.notes.map((one) => `${one.mark}|${wordsIn(one.blocks).trim()}`), ['1|cold', '*|on account', '♣|a month', '2|paid']);
  const [line] = paragraphsOf(doc.blocks);
  assert.deepEqual(line.inlines.map((one) => (one.kind === 'text' ? one.text : one.kind === 'note' ? one.note : one.kind)), ['Rent', 0, ' and heating', 1, ' in', 2, ' May', 3]);
});

test('a button to click on shows its words once', async () => {
  const doc = await open([
    { runs: ['\x13 MACROBUTTON NoMacro [Document Title]\x15\r'] },
    { runs: ['Date: \x13MACROBUTTON  InsertDate [Alt+R ', ['for', entry(0x0835, 1)], ' Date]\x14[Alt+R for Date]\x15, see \x13 GOTOBUTTON Annex page \x13 PAGEREF Annex \x144\x15\x15.\r'] },
    { runs: ['\x13 PRINT MACROBUTTON no words \x15Rest\r'] },
  ]);
  assert.equal(wordsIn(doc.blocks), '[Document Title]/Date: [Alt+R for Date], see page 4./Rest');
  assert.deepEqual(doc.remarks, []);
});

test('a field Word works out anew each time says that it is missing', async () => {
  const doc = await open([{ runs: ['Clause \x13 AUTONUMLGL \x15 Rent, \x13 EQ \\f(1;2) \x15 of it, \x13 PAGE \x143\x15, \x13 SYMBOL 254 \x14x\x15\r'] }]);
  assert.equal(wordsIn(doc.blocks), 'Clause [?] Rent, [?] of it, 3, x');
  assert.match(doc.remarks.join(), SIGNS);
});

test('a symbol whose font is not known is no guess', async () => {
  const doc = await open([{ runs: ['a ', symbol(3, 0xf0fe), ' b ', symbol(99, 0xf0fe), ' c ', ['(', entry(0x0855, 1)], ' d \uf06f\r'] }]);
  assert.equal(wordsIn(doc.blocks), 'a [?] b [?] c [?] d [?]');
  assert.match(doc.remarks.join(), SIGNS);
});

test('a note that mentions MIME-Version is still a text', async () => {
  const bytes = new TextEncoder().encode('Customer: Anna\nMIME-Version: 1.0\nAmount: 250.00\n\nThanks');
  const page = await parseOld(bytes, { name: 'notes.doc', mime: '', blob: new Blob([bytes]) });
  assert.equal(page.kind, 'text'); // shown whole; as a mail it would begin after its first empty line
});
