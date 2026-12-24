// A table read from a file says what the person saw in their own program (24.12.2026): the made workbooks of sheet-files.ts go
// through every reader, and the words, looks, hidden parts and limits are counted. Number formats have sheet-numbers.test.ts.
// Owns: the readers, the colours and the places of the sheet view. Never: how it looks on a screen (the lab's pictures).

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { colour, contrast, fillOn, inkOn, readable, type Paper } from '../../../../src/ui/workspace/file-view/sheet/colours.ts';
import { readCsv, separatorOf } from '../../../../src/ui/workspace/file-view/sheet/csv.ts';
import { frozenWithin, hiddenLine, layoutOf, needs, reachOf, rowPlaceAt, widerThan } from '../../../../src/ui/workspace/file-view/sheet/layout.ts';
import { cutNote, SHEET_LIMITS, wideNote, type Cell, type Table, type Workbook } from '../../../../src/ui/workspace/file-view/sheet/model.ts';
import { parseWorkbook } from '../../../../src/ui/workspace/file-view/sheet/parse.ts';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { zip } from '../../files/office-fixture.ts';
import { budget, damaged, day, everything, files, latin, letters, locked, lockedOds, long, members, PICTURE, trip, utf8, workbook } from './sheet-files.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const read = async (bytes: Bytes, tag = 'en-US'): Promise<Workbook> => parseWorkbook(bytes, undefined, tag);
const sheet = async (bytes: Bytes, name: string, tag?: string): Promise<Table> => {
  const found = (await read(bytes, tag)).sheets.find((one) => one.name === name);
  assert.ok(found, `there is a sheet ${name}`);
  return found.table();
};
/** The cell a person calls "B2". */
function at(table: Table, ref: string): Cell | undefined {
  const [, name, row] = /^([A-Z]+)(\d+)$/.exec(ref) ?? [];
  return table.rows[Number(row) - 1]?.cells.find((cell) => letters(cell.col) === name);
}
const says = (table: Table, ref: string): string | undefined => at(table, ref)?.text;
const refuses = (bytes: Bytes, words: string): Promise<void> => assert.rejects(() => read(bytes), (error) => error instanceof CannotShow && error.message === words);

test('an ordinary workbook reads as in Excel', async () => {
  const book = await read(budget());
  assert.deepEqual(book.sheets.map(({ name, hidden }) => [name, !!hidden]), [['Budget', false], ['Sums', false], ['Old plan', true]]);
  assert.equal(book.active, 0);
  const table = await book.sheets[0].table();
  assert.equal(says(table, 'A1'), 'Club budget 2026');
  assert.equal(says(table, 'B2'), 'Donnerstag, 24. Dezember 2026', 'the format names German, so the day is German on an English page too');
  assert.equal(says(table, 'A4'), '05/01/2026');
  assert.deepEqual([says(table, 'C4'), at(table, 'C4')?.ink, at(table, 'C4')?.kind], ['-42.90 €', '#ff0000', 'number']);
  assert.deepEqual([says(table, 'C7'), at(table, 'C7')?.ink], ['1,253.50 €', undefined]);
  assert.equal(says(table, 'D5'), '1.3%');
  assert.deepEqual([says(table, 'E4'), says(table, 'E5'), at(table, 'E4')?.kind], ['FALSE', 'TRUE', 'flag']);
  assert.equal(says(table, 'C49'), '-8,432.15 €');
  assert.equal(table.rows.length, 49);
  assert.equal(table.width, 7);
  assert.deepEqual(table.merges, [{ row: 0, col: 0, rows: 1, cols: 7 }]);
  assert.deepEqual(table.frozen, { rows: 3, columns: 1 });
  assert.deepEqual([table.rows[0]?.height, table.rows[0]?.fixed], [40, true]);
  assert.equal(table.rows[7]?.hidden, true);
  assert.equal(table.columns[5]?.hidden, true);
  const { look } = at(table, 'B3') ?? {};
  assert.deepEqual([look?.bold, look?.ink, look?.fill, look?.align, look?.top?.width], [true, '#ffffff', '#1f3864', 'center', 1]);

  const german = await sheet(budget(), 'Budget', 'de-DE');
  assert.deepEqual([says(german, 'C4'), says(german, 'C7'), says(german, 'D5'), says(german, 'E4')], ['-42,90 €', '1.253,50 €', '1,3%', 'FALSCH']);
});

test('a shared string is decoded once; a formula awaiting text still shows', async () => {
  const after = '<sheetData><row r="2"><c r="A2" t="str"><f>UPPER(A1)</f><v/></c></row></sheetData>';
  const table = await sheet(workbook({ sheets: [{ name: 'S', rows: [['_x005F_x0041_']], after }] }), 'S');
  assert.equal(says(table, 'A1'), '_x0041_');
  assert.equal(says(table, 'A2'), '=UPPER(A1)');
});

test('a date stored as a date stays a date even without a format', async () => {
  const rows = [[{ iso: '2026-12-24' }, { iso: '2026-12-24T08:30:00' }]];
  for (const calendar1904 of [true, false]) {
    const table = await sheet(workbook({ calendar1904, sheets: [{ name: 'S', rows }] }), 'S', 'de-DE');
    assert.deepEqual([says(table, 'A1'), says(table, 'B1')], ['24.12.2026', '24.12.2026 08:30']);
  }
});

test('a first column called PK does not turn a list into a zip', async () => {
  const table = await sheet(utf8('PK,Name\n007,Tea'), 'Sheet 1');
  assert.equal(says(table, 'A2'), '007');
});

test('a formula shows its stored value, and itself when there is none', async () => {
  const table = await sheet(budget(), 'Sums');
  assert.deepEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6'].map((ref) => says(table, ref)), ['14,230.50 €', '-22,662.65 €', '=SUM(A1:A9)', 'ok & <fine>', '#DIV/0!', 'TRUE']);
  const waiting = await sheet(workbook({ recount: true, sheets: [{ name: 'One', rows: [[{ v: 0, f: 'A2*2' }, { v: 12, f: 'A2*3' }]] }] }), 'One');
  assert.equal(says(waiting, 'A1'), '=A2*2', 'a program that never worked it out wrote a 0');
  assert.equal(says(waiting, 'B1'), '12');
});

test('dates and numbers in every dress', async () => {
  const seen = async (tag: string): Promise<(string | undefined)[]> => { const table = await sheet(everything(), 'Formate', tag); return table.rows.map((_, row) => says(table, `B${row + 1}`)); };
  assert.deepEqual(await seen('en-US'), ['12/24/2026', '24/12/2026 18:00', 'Donnerstag, 24. Dezember 2026', 'Dec 24, 2026', '13:30', '36:00', '1,234,567', '(1,234.50)', '12.3%', 'No. 007', '1.23E+07', '007', '0.3', '1.23457E+17']);
  assert.deepEqual(await seen('de-DE'), ['24.12.2026', '24.12.2026 18:00', 'Donnerstag, 24. Dezember 2026', 'Dec 24, 2026', '13:30', '36:00', '1.234.567', '(1.234,50)', '12,3%', 'No. 007', '1,23E+07', '007', '0,3', '1,23457E+17']);
  const old = await sheet(workbook({ calendar1904: true, sheets: [{ name: 'Mac', rows: [[{ v: day(2026, 12, 24) - 1462, s: 'date' }, { v: 0, s: 'date' }]] }] }), 'Mac');
  assert.deepEqual([says(old, 'A1'), says(old, 'B1')], ['24/12/2026', '01/01/1904']);
});

test('notes, links, rich text, turned and merged cells', async () => {
  const book = await read(everything());
  assert.equal(book.active, 1);
  const table = await book.sheets[0].table();
  assert.deepEqual(['B1', 'C1', 'C5', 'B8'].map((ref) => says(table, ref)), ['Größe & Maß', 'Straße', 'Two parts', 'Two lines:\nabove and below']);
  assert.equal(at(table, 'B2')?.note, 'Asked twice, no answer yet.');
  assert.equal(at(table, 'C2')?.link, 'https://example.org/verein?a=1&b=2');
  assert.equal(at(table, 'C3')?.link, undefined, 'a link that runs something is words only');
  assert.deepEqual([says(table, 'C4'), at(table, 'C4')?.link], ['Search', 'https://example.org/search']);
  assert.equal(at(table, 'A2')?.look?.turn, 'up');
  assert.equal(at(table, 'B5')?.look?.wrap, true);
  assert.equal(at(table, 'E4')?.look?.strike, true);
  assert.equal(at(table, 'E5')?.look?.indent, 2);
  assert.deepEqual(table.merges, [{ row: 1, col: 0, rows: 5, cols: 1 }, { row: 7, col: 3, rows: 2, cols: 3 }].map((merge) => ({ ...merge, rows: Math.min(merge.rows, table.rows.length - merge.row) })));
});

test('a table with a style, a picture, a text box, a chart that is named', async () => {
  const prices = await sheet(everything(), 'Preisliste', 'de-DE');
  assert.deepEqual([at(prices, 'A1')?.look?.fill, at(prices, 'A1')?.look?.ink, at(prices, 'A1')?.look?.bold], ['#4472c4', '#ffffff', true]);
  assert.ok(at(prices, 'A2')?.look?.fill, 'the first row of values is striped');
  assert.equal(at(prices, 'A3')?.look?.fill, undefined);
  assert.deepEqual([says(prices, 'A2'), says(prices, 'C3')], ['Äpfel', '2,05 €']);

  const drawn = await sheet(everything(), 'Bild & Text');
  assert.equal(drawn.floats.length, 2);
  const [picture, box] = drawn.floats;
  assert.deepEqual([picture.from.col, picture.from.row, picture.to?.col, picture.to?.row], [0, 2, 3, 8]);
  assert.deepEqual(new Uint8Array(await picture.picture!.arrayBuffer()), PICTURE);
  assert.equal(box.text, 'Please return by Friday.\nThank you!');
  assert.deepEqual(drawn.notes, ['1 chart is not shown here.']);
  assert.ok(drawn.rows.length >= 14, 'the sheet is long enough for what floats on it');
  assert.deepEqual((await sheet(everything(), 'Diagramm')).notes, ['This sheet is a chart. Charts are not shown here.']);
});

test('an OpenDocument table', async () => {
  const book = await read(trip());
  assert.deepEqual(book.sheets.map(({ name, hidden }) => [name, !!hidden]), [['Reise', false], ['Zweite', false], ['Alt', true]]);
  const table = await book.sheets[0].table();
  assert.deepEqual(['A1', 'A2', 'B2', 'C2', 'E2', 'B3', 'C3', 'E3'].map((ref) => says(table, ref)), ['Station', 'Köln', '03.07.26', '129,50 €', 'Hotel  am Fluss', '05.07.26 14:30', '-40,00 €', 'Pfand zurück,\nzweite Zeile']);
  assert.deepEqual([at(table, 'C2')?.ink, at(table, 'C3')?.ink], [undefined, '#ff0000']);
  assert.equal(at(table, 'E2')?.link, 'https://example.org/hotel');
  assert.equal(at(table, 'E3')?.note, 'Per Karte bezahlt');
  assert.deepEqual([4, 5, 6].map((row) => [says(table, `A${row}`), says(table, `C${row}`)]), Array.from({ length: 3 }, () => ['Fahrkarte', '19,00 €']));
  assert.match(says(table, 'B4') ?? '', /^50(\.00)?%$/);
  assert.equal(table.rows[6]?.hidden, true);
  assert.equal(table.columns[3]?.hidden, true);
  assert.deepEqual(table.merges, [{ row: 7, col: 0, rows: 1, cols: 3 }]);
  assert.match(says(table, 'A9') ?? '', /^=SUM\(/);
  assert.deepEqual(table.frozen, { rows: 1, columns: 0 });
  assert.equal(table.floats.length, 1);
  assert.equal(Math.round(table.columns[0]?.width ?? 0), 189);
  assert.deepEqual([Math.round(table.rows[0]?.height ?? 0), table.rows[0]?.fixed], [38, true]);
  const { look } = at(table, 'A1') ?? {};
  assert.deepEqual([look?.fill, look?.ink, look?.bold, look?.align, look?.scale], ['#1f3864', '#ffffff', true, 'center', 1.2]);
  assert.ok(table.rows.length < 40, 'the empty end of the sheet is no part of it');
  assert.equal(says(await book.sheets[1].table(), 'A1'), '1.234,5');
});

test('a repeated OpenDocument row runs out of colour, not words, links or notes', async (t) => {
  const { blanks } = SHEET_LIMITS;
  t.after(() => { SHEET_LIMITS.blanks = blanks; });
  SHEET_LIMITS.blanks = 3;
  const data = `<office:document-content>
    <office:automatic-styles><style:style style:name="tint" style:family="table-cell">
      <style:table-cell-properties fo:background-color="#e2efda"/>
    </style:style></office:automatic-styles>
    <table:table table:name="S">
      <table:table-row table:number-rows-repeated="5">
        <table:table-cell table:style-name="tint" table:number-columns-repeated="2"/>
        <table:table-cell><text:p>Tea</text:p></table:table-cell>
        <table:table-cell><office:annotation><text:p>Hot</text:p></office:annotation></table:table-cell>
        <table:table-cell><text:p><text:a xlink:href="https://example.org/"/></text:p></table:table-cell>
      </table:table-row>
      <table:table-row><table:table-cell table:style-name="tint"/><table:table-cell><text:p>End</text:p></table:table-cell></table:table-row>
    </table:table>
  </office:document-content>`;
  const table = await sheet(new Uint8Array(zip([{ name: 'content.xml', data }])), 'S');
  assert.deepEqual(table.rows.map((row) => row?.cells.length), [5, 4, 3, 3, 3, 1]);
  assert.ok(at(table, 'A2')?.look?.fill);
  assert.equal(says(table, 'C5'), 'Tea');
  assert.equal(at(table, 'D5')?.note, 'Hot');
  assert.equal(at(table, 'E5')?.link, 'https://example.org/');
  assert.equal(says(table, 'B6'), 'End');
});

test('Excel table styles share one allowance with the sheet’s own coloured blanks', async (t) => {
  const { blanks } = SHEET_LIMITS;
  t.after(() => { SHEET_LIMITS.blanks = blanks; });
  SHEET_LIMITS.blanks = 4;
  const rows = [[{ s: 'green' }, 'One', undefined, 'Two', undefined, 'Three']];
  const parts = ['B1:C1', 'D1:E1', 'F1'].map((ref, index) => ({
    name: `xl/tables/table${index}.xml`,
    data: `<table ref="${ref}"><tableStyleInfo name="TableStyleMedium2"/></table>`,
  }));
  const table = await sheet(workbook({ sheets: [{ name: 'S', rows, rels: parts.map(({ name }): [string, string] => ['table', name.replace('xl/', '../')]) }], parts }), 'S');
  assert.ok(at(table, 'A1')?.look?.fill);
  assert.ok(at(table, 'C1')?.look?.fill);
  assert.equal(says(table, 'D1'), 'Two');
  assert.equal(at(table, 'D1')?.look?.fill, undefined);
  assert.equal(at(table, 'E1'), undefined);
  assert.ok(at(table, 'F1')?.look?.fill, 'the smaller range still fits');
});

test('what cannot be shown says why', async () => {
  await refuses(locked(), 'It is protected with a password.');
  await refuses(lockedOds(), 'It is protected with a password.');
  await refuses(new Uint8Array(0), 'It is empty.');
  await assert.rejects(() => read(damaged()), CannotShow);
  await refuses(Uint8Array.from({ length: 4000 }, (_, place) => (place * 7919) % 251), 'It is not a table.');
});

test('a list as text keeps every value as it stands', async () => {
  const table = await (await readCsv(members())).sheets[0].table();
  assert.deepEqual(table.rows.map((row) => row?.cells.map(({ text }) => text)), [
    ['Nr.', 'Name', 'Telefon', 'Beitrag', 'Bemerkung'], ['007', 'Müller', '+43 660 0000000', '1.000,50', 'zahlt jährlich; per Rechnung'],
    ['008', 'Größl', '0660/0000001', '-20,00', 'erste Zeile\nzweite Zeile'], ['009', 'Der "Neue"', '€ 15'],
  ]);
  assert.equal(at(table, 'E3')?.look?.wrap, true);
  assert.equal(at(table, 'D4')?.text, '€ 15');
  const first = async (bytes: Bytes): Promise<(string | undefined)[]> => { const { rows } = await (await readCsv(bytes)).sheets[0].table(); return rows.map((row) => row?.cells.map(({ text }) => text).join('¦')); };
  assert.deepEqual(await first(utf8('a,b\n1.5,"x, y"\n\n"2","he said ""no"""')), ['a¦b', '1.5¦x, y', undefined, '2¦he said "no"']);
  assert.deepEqual(await first(utf8('\ufeffa\tb\n0120\t1,5\n')), ['a¦b', '0120¦1,5']);
  assert.deepEqual(await first(utf8('a|b\r1|2')), ['a¦b', '1¦2']);
  assert.deepEqual(await first(utf8('sep=;\r\n1,5;2,5\r\n')), ['1,5¦2,5']);
  assert.deepEqual(await first(utf8('one, two and three')), ['one¦ two and three']);
  assert.deepEqual(await first(latin('Straße;5')), ['Straße¦5']);
  const wide = new Uint8Array(Buffer.from('\ufeffName;Größe\r\nÄpfel;007', 'utf16le')) as Bytes;
  assert.deepEqual(await first(wide), ['Name¦Größe', 'Äpfel¦007']);
  assert.equal(separatorOf('1,50;2,50;3,50\n4,50;5,50;6,50'), ';', 'the commas belong to the numbers');
  assert.deepEqual(await first(utf8('a,"never closed\nb,c')), ['a¦never closed\nb,c']);
});

test('a very long and a very wide table stay within their limits', async () => {
  const started = performance.now();
  const table = await sheet(long(), 'Readings');
  assert.equal(table.rows.length, 100_000);
  assert.deepEqual([says(table, 'A100000'), says(table, 'B2')], ['99999', '01/01/2026 00:00']);
  const layout = await layoutOf(table);
  assert.equal(layout.rows.length, 100_000);
  assert.ok(performance.now() - started < 30_000, `read and laid out in ${Math.round(performance.now() - started)} ms`);
  assert.equal(rowPlaceAt(layout, layout.top[50_000] + 1), 50_000);

  const lines = await (await readCsv(utf8('a;b\n'.repeat(SHEET_LIMITS.rows + 5)))).sheets[0].table();
  assert.equal(lines.rows.length, SHEET_LIMITS.rows);
  assert.deepEqual(lines.notes, [cutNote(SHEET_LIMITS.rows)]);
  const wide = await (await readCsv(utf8(Array.from({ length: 3_000 }, (_, place) => place).join(';')))).sheets[0].table();
  assert.equal(wide.width, SHEET_LIMITS.columns);
  assert.deepEqual(wide.notes, [wideNote]);

  // one coloured column down to the last row Excel has, and one word far away
  const far = `<row r="1048576"><c r="XFD1048576" t="inlineStr"><is><t>far</t></is></c></row>`;
  const strange = await sheet(workbook({ sheets: [{ name: 'S', rows: [['here']], cols: '<col min="1" max="16384" width="900" customWidth="1"/>', after: `<sheetData>${far}</sheetData><mergeCells><mergeCell ref="A1:XFD1048576"/><mergeCell ref="B2"/><mergeCell ref="nonsense"/></mergeCells>` }] }), 'S');
  assert.equal(says(strange, 'A1'), 'here');
  assert.ok(strange.rows.length <= SHEET_LIMITS.rows && strange.width <= SHEET_LIMITS.columns);
});

test("a document's own colours can be read on both pages", async () => {
  const papers: Paper[] = [{ dark: false, ground: '#ffffff', text: '#1b1c1f' }, { dark: true, ground: '#17181b', text: '#e9e9ea' }];
  const table = await sheet(everything(), 'Überblick');
  for (const paper of papers) {
    for (const row of table.rows) {
      for (const cell of row?.cells ?? []) {
        const fill = fillOn(cell.look?.fill, paper);
        const ink = inkOn(cell.ink ?? cell.look?.ink, fill, paper) ?? paper.text;
        assert.ok(contrast(ink, fill ?? paper.ground) >= 4.5, `${cell.text}: ${ink} on ${fill ?? paper.ground}`);
      }
    }
  }
  assert.equal(readable('#c00000', '#ffffff'), '#c00000', 'what can be read stays as the file has it');
  assert.equal(fillOn('#ffffff', papers[1]), undefined, 'white is the page itself');
  assert.equal(colour('red;background:url(x)'), undefined);
});

test('widths, hidden parts, frozen parts and text that runs on', async () => {
  const table = await sheet(budget(), 'Budget');
  const width = (layout: { left: Float64Array }, col: number): number => layout.left[col + 1] - layout.left[col];
  const layout = await layoutOf(table);
  assert.deepEqual(layout.hidden, { rows: 1, columns: 1 });
  assert.equal(layout.rows.length, 48);
  assert.equal(width(layout, 5), 0);
  assert.ok(width(layout, 0) >= 84);
  const whole = await layoutOf(table, true);
  assert.equal(whole.rows.length, 49);
  assert.ok(width(whole, 5) >= 60);
  assert.deepEqual(layout.mergesAt(0), table.merges);
  assert.deepEqual(frozenWithin(layout, table.frozen, { width: 390, height: 600 }), { rows: 3, columns: 1 });
  assert.deepEqual(frozenWithin(layout, { rows: 40, columns: 7 }, { width: 390, height: 600 }).columns, 1, 'the frozen part never fills the phone');

  const mixed = await sheet(everything(), 'Überblick');
  const places = await layoutOf(mixed);
  const cellsOf = (row: number): Cell[] => mixed.rows[row - 1]?.cells ?? [];
  const reach = (row: number, col: number): [number, number] => reachOf(cellsOf(row), cellsOf(row).findIndex((cell) => cell.col === col), places, places.mergesAt(row - 1));
  assert.ok(reach(6, 1)[1] > 3, 'over the empty cells beside it');
  assert.deepEqual(reach(7, 1), [1, 2], 'cut by its neighbour');
  assert.ok(places.top[5] - places.top[4] > 50, 'a wrapped text makes its row high');
  const list = await layoutOf(await (await readCsv(members())).sheets[0].table());
  assert.ok(width(list, 2) > 90, 'a column without a width fits its words');

  // a page whose digits are wider than assumed gives numbers more room, and one with narrow digits none less
  const digits = (each: number) => widerThan((text) => text.length * each);
  assert.equal(digits(4), 1);
  const wider = await layoutOf(table, false, digits(9.5));
  assert.ok(wider.wide > 1.2);
  for (const cell of table.rows.flatMap((row) => row?.cells ?? [])) {
    if (cell.kind === 'number' && !table.columns[cell.col]?.hidden) assert.ok(width(wider, cell.col) >= needs(cell, wider.wide), `${cell.text} fits`);
  }
  assert.ok(wider.left[7] > layout.left[7]);

  assert.equal(hiddenLine(3, 1, 1), '3 rows, 1 column and 1 sheet are hidden');
  assert.equal(hiddenLine(1, 0, 0), '1 row is hidden');
  assert.equal(hiddenLine(0, 0, 0), '');
});

test('every made file is there for the pictures', () => {
  const names = files().map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(files().every(({ bytes }) => bytes.length > 0));
});
