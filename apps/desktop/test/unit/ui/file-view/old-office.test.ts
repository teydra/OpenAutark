// Read the same files the lab draws and inspect both their models and their errors.
// Owns: the old Office formats, their envelope and disguised exports. Never: needs a window.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packed } from '../../../../src/ui/workspace/file-view/old-office/attached.ts';
import { compound } from '../../../../src/ui/workspace/file-view/old-office/cfb.ts';
import { expand } from '../../../../src/ui/workspace/file-view/old-office/lzfu.ts';
import { readXls } from '../../../../src/ui/workspace/file-view/old-office/xls.ts';
import { parseOld } from '../../../../src/ui/workspace/file-view/old-office/parse.ts';
import { pageOf } from '../../../../src/ui/workspace/file-view/mail/page.ts';
import { paragraphsOf, wordsOf } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { blank, documentFile, files, folder, message, slides, tableFile, workbook } from './old-office-files.ts';
import { budget } from './sheet-files.ts';

const parse = (bytes: Uint8Array<ArrayBuffer>, name = 'wrong.doc') => parseOld(bytes, { name, mime: '', blob: new Blob([bytes]) });

test('an Excel string changes width twice and its formatting continues without a width byte', async () => {
  const page = await parse(workbook());
  assert.equal(page.kind, 'sheet');
  const book = await readXls(compound(workbook()).streams.get('Workbook')!, 'en-US');
  assert.equal(book.sheets[0].name, 'Reise');
  assert.equal(book.sheets[1].hidden, true);
  const table = await book.sheets[0].table();
  const values = table.rows.map((row) => row?.cells.map((cell) => cell.text));
  assert.deepEqual(values, [['Café 旅 24'], ['Tickets', '3', '-8.25'], ['2023-12-25', '24.75', '24.75'], ['Paid']]);
  assert.equal(table.columns[1]?.width, 112);
  assert.deepEqual(table.frozen, { columns: 0, rows: 1 });
  assert.deepEqual(table.merges, [{ col: 0, row: 0, rows: 1, cols: 3 }]);
  assert.equal((await book.sheets[1].table()).rows[0]?.cells[0].text, '24.75');
});

test('older Book uses local letters and no Unicode flag', async () => {
  const page = await parse(workbook(true), 'sheet.xlt');
  assert(page.kind === 'sheet');
  const table = await page.book.sheets[0].table();
  assert.equal(table.rows[0]?.cells[0].text, 'Büro 1');
  assert.equal(table.rows[3]?.cells[0].text, 'Paid');
  // an empty text ends its record; the cells after it are still there
  assert.deepEqual(table.rows[4]?.cells.filter((cell) => cell.text).map((cell) => [cell.col, cell.text.replace(',', '.')]), [[1, '24.75'], [3, '24.75']]);
});

test('Word pieces out of file order, direct style, heading, table, saved field result and note', async () => {
  const page = await parse(documentFile());
  assert(page.kind === 'word');
  const { blocks, notes } = page.doc;
  const lines = [...paragraphsOf(blocks)];
  assert.deepEqual(lines.map(wordsOf), ['Weekend in Köln', 'Tickets', 'Price', 'Train', '€ 24.75', 'Read the timetable.']);
  assert.equal(lines[0].level, 1);
  const title = lines[0].inlines[0];
  assert(title.kind === 'text' && title.look.bold && title.look.size === 18);
  assert(blocks[1].kind === 'table' && blocks[1].rows.length === 2);
  assert(lines.at(-1)?.inlines.some((item) => item.kind === 'text' && item.link === 'https://example.org/trip'));
  assert(lines.at(-1)?.inlines.some((item) => item.kind === 'note' && item.note === 0));
  assert.match([...paragraphsOf(notes[0].blocks)].map(wordsOf).join(''), /bring your pass/);
});

test('a table cell keeps all its paragraphs, and the table stays whole', async () => {
  const page = await parse(tableFile([
    ['Before\r'], ['One\r', 'cell'], ['two\x07', 'cell'], ['Three\r', 'cell'], ['four\x07', 'cell'], ['\x07', 'row'],
    ['Five\x07', 'cell'], ['Six\x07', 'cell'], ['\x07', 'row'], ['After\r'],
  ]));
  assert(page.kind === 'word');
  const { blocks } = page.doc;
  assert.deepEqual(blocks.map((block) => block.kind), ['paragraph', 'table', 'paragraph']);
  assert(blocks[1].kind === 'table');
  assert.deepEqual(blocks[1].rows.map((row) => row.cells.map((cell) => [...paragraphsOf(cell.blocks)].map(wordsOf))), [[['One', 'two'], ['Three', 'four']], [['Five'], ['Six']]]);
  assert.deepEqual([...paragraphsOf(blocks)].map(wordsOf), ['Before', 'One', 'two', 'Three', 'four', 'Five', 'Six', 'After']);
  // a table the file breaks off loses no words
  const torn = await parse(tableFile([['One\x07', 'cell'], ['Two\r', 'cell']]));
  assert(torn.kind === 'word');
  assert.deepEqual([...paragraphsOf(torn.doc.blocks)].map(wordsOf).filter(Boolean), ['One', 'Two']);
});

test('the list orders slides, the newest edit supplies text inside each drawing', async () => {
  const page = await parse(slides());
  assert(page.kind === 'slides');
  assert.equal(page.deck.count, 2);
  assert.deepEqual((await page.deck.slide(0)).words, ['Arrival', 'Meet at the bridge.', 'Walk to the café.']);
  assert.deepEqual((await page.deck.slide(1)).words, ['The return trip', 'Leave before sunset.']);
});

test('mail uses the existing safe page; inner mail opens independently without the outer attachment', async () => {
  const page = await parse(message());
  assert(page.kind === 'mail');
  const { mail } = page;
  assert.equal(mail.subject, 'Weekend in Köln');
  assert.equal(mail.from[0].address, 'desk@example.org');
  assert.equal(mail.to[0].address, 'group@example.org');
  assert.equal(mail.sent, Date.UTC(2020, 9, 4, 12));
  assert.match(pageOf(mail, 1000).html, /data:image\/png/);
  const inner = mail.files.find((f) => f.name.endsWith('.msg'))!;
  const opened = await parse(inner.bytes(), inner.name);
  assert(opened.kind === 'mail');
  assert.equal(opened.mail.text, 'Departure at ten.');
  assert.equal(opened.mail.files.length, 0);
  assert.deepEqual(mail.files.find((f) => f.name.endsWith('.xls'))!.bytes(), workbook());
});

test('compressed rich text uses its dictionary and respects the declared output size', async () => {
  const data = Uint8Array.of(19, 0, 0, 0, 10, 0, 0, 0, 76, 90, 70, 117, 0, 0, 0, 0, 1, 0, 4, 32, 72, 105, 125);
  assert.equal(new TextDecoder().decode(expand(data)), '{\\rtf1 Hi}');
  const page = await parse(packed(folder({ '__properties_version1.0': blank(32), '__substg1.0_10090102': data })));
  assert(page.kind === 'mail');
  assert.equal(page.mail.text?.trim(), 'Hi');
  data[7] = 127;
  assert.throws(() => expand(data), CannotShow);
});

test('a different program saved the .xls export', async () => {
  const name = 'export.xls';
  assert.equal((await parse(files()[4].bytes, name)).kind, 'html');
  for (const bytes of [budget(), new TextEncoder().encode('A;B\n1;2')]) {
    const page = await parse(bytes, name);
    assert(page.kind === 'sheet');
    assert((await page.book.sheets[0].table()).rows.length > 1);
  }
});

test('the XML of Office 2003 says what it is; a web page packed like a mail opens as its page', async () => {
  const head = '<?xml version="1.0"?>\n';
  const table = `${' '.repeat(5000)}<Table><Row/></Table>`;
  for (const [name, text] of [
    ['a.xls', `${head}<?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">${table}</Workbook>`],
    ['b.xls', `${head}<ss:Workbook xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${table}</ss:Workbook>`],
    ['c.doc', `${head}<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body/></w:wordDocument>`],
  ]) await assert.rejects(parse(new TextEncoder().encode(text), name), /old XML format/);
  const packedPage = ['Subject: Exported', 'MIME-Version: 1.0', 'Content-Type: multipart/related; boundary="x"', '', '--x',
    'Content-Type: text/html; charset=UTF-8', '', '<html><body><h1>Packing list</h1></body></html>', '--x--', ''].join('\r\n');
  const page = await parse(new TextEncoder().encode(packedPage), 'Export.doc');
  assert(page.kind === 'mail');
  assert.match(page.mail.html ?? '', /Packing list/);
});

test('damaged or protected files give one plain reason before drawing', async () => {
  await assert.rejects(parse(files()[5].bytes), CannotShow);
  const old = Uint8Array.of(9, 8, 4, 0, 0, 6, 5, 0, 47, 0, 0, 0);
  for (const bytes of [documentFile(true), packed(folder({ Workbook: old })), packed(folder({ EncryptedPackage: blank(10) }))]) {
    await assert.rejects(parse(bytes), /protected with a password/);
  }
});

test('a second DIFAT page, and cycles or impossible sizes in each kind of chain', () => {
  const big = blank(8 * 1024 * 1024);
  big[big.length - 1] = 123;
  const bytes = packed(folder({ Big: big, Small: Uint8Array.of(97) }));
  assert.equal(compound(bytes).streams.get('Big')!.at(-1), 123);
  const data = new DataView(bytes.buffer);
  const fat = (data.getUint32(76, true) + 1) * 512;
  const mini = (data.getUint32(60, true) + 1) * 512;
  for (const [at, value] of [[fat, 0], [mini, 0], [512 + 128 + 68, 1], [512 + 128 + 120, 0xffffffff]]) {
    const saved = data.getUint32(at, true);
    data.setUint32(at, value, true);
    assert.throws(() => compound(bytes), CannotShow);
    data.setUint32(at, saved, true);
  }
});

test('empty styled mail falls back to the plain message', async () => {
  const page = await parse(packed(folder({
    '__properties_version1.0': blank(32),
    '__substg1.0_10130102': new TextEncoder().encode('<style>body{color:red}</style><p>&nbsp;</p>'),
    '__substg1.0_1000001E': new TextEncoder().encode('The earlier train'),
  })));
  assert(page.kind === 'mail');
  assert.equal(page.mail.html, null);
  assert.equal(page.mail.text, 'The earlier train');
});
