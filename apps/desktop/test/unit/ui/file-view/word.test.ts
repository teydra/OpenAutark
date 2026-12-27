// Word documents in the Media tab (24.12.2026): the reader against the made files of word-files.ts and against small bodies that hold
// one thing each, then the pure half of the page: which look a value of the file becomes, and how a long document is cut in parts.
// Owns: these assertions only. Never: a page – the lab photographs that.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xmlTokens } from '../../../../src/shared/files/xml-scan.ts';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { deep, elems, endedEarly, at as said, startLooking, treesIn, unwrapped } from '../../../../src/ui/workspace/file-view/word/docx/xml-tree.ts';
import { commonLook, fontOf, groundStyle, headRows, isLayout, paragraphStyle, readable, runStyle, usualOf } from '../../../../src/ui/workspace/file-view/word/looks.ts';
import { WORD_LIMITS, addText, hexColour, newDocument, paragraph, paragraphsOf, safeLink, wordsOf, type Block, type FlowDocument, type Inline, type Paragraph, type Picture, type Table } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { formatNumber } from '../../../../src/ui/workspace/file-view/word/numbers.ts';
import { parseWord } from '../../../../src/ui/workspace/file-view/word/parse.ts';
import { markKey, noteKey, notesIn, partWith, partsOf, spotKey, tidy } from '../../../../src/ui/workspace/file-view/word/parts.ts';
import { files, word } from './word-files.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const open = (name: string, bytes: Bytes): Promise<FlowDocument> => parseWord(bytes, { name, mime: '', blob: new Blob([bytes]) });
const made = (name: string): Promise<FlowDocument> => open(name, files().find((file) => file.name === name)!.bytes);
const body = (xml: string, ...more: Parameters<typeof word> extends [string, ...infer Rest] ? Rest : never): Promise<FlowDocument> => open('test.docx', word(xml, ...more));
const refuses = (name: string, bytes: Bytes, sentence: RegExp) => assert.rejects(open(name, bytes), (error: unknown) => error instanceof CannotShow && sentence.test(error.message));

const all = (blocks: Block[]): string[] => [...paragraphsOf(blocks)].map(wordsOf);
const find = (blocks: Block[], text: string): Paragraph => {
  const one = [...paragraphsOf(blocks)].find((candidate) => wordsOf(candidate).includes(text));
  assert.ok(one, `"${text}" is there`);
  return one;
};
type Text = Extract<Inline, { kind: 'text' }>;
const texts = (one: Paragraph): Text[] => one.inlines.filter((inline): inline is Text => inline.kind === 'text');
const runOf = (blocks: Block[], text: string): Text => texts(find(blocks, text)).find((run) => run.text.includes(text))!;
const pictures = (blocks: Block[]): Picture[] => [...paragraphsOf(blocks)].flatMap((one) => one.inlines.flatMap((inline) => (inline.kind === 'picture' ? [inline.picture] : [])));
const tables = (blocks: Block[]): Table[] => blocks.filter((block): block is Table => block.kind === 'table');

test('a letter keeps its letterhead, its umlauts, its lists and its table', async () => {
  const doc = await made('Offer letter.docx');
  const [logo] = pictures(doc.header);
  assert.equal(logo.blob?.type, 'image/png');
  assert.equal(logo.alt, 'Logo');
  assert.ok(doc.header.some((block) => block.kind === 'paragraph' && block.inlines.some((inline) => inline.kind === 'gap') && block.edges?.bottom?.colour === '#0f6e78'), 'the address stands at the far side, a line below');
  assert.ok(all(doc.blocks).includes('Angebot für die neue Küche – Übersicht der Möglichkeiten'));
  assert.equal(find(doc.blocks, 'Wien, 24. Dezember 2026').align, 'end');
  assert.equal(runOf(doc.blocks, 'zwei Größen').look.bold, true);
  assert.equal(runOf(doc.blocks, '31. Jänner 2027').look.underline, true);
  assert.deepEqual(['die genauen Maße', 'ein Foto', 'Wasser'].map((text) => find(doc.blocks, text).mark?.text), ['•', '•', '○']);
  const [table] = tables(doc.blocks);
  assert.equal(table.rows[0].header, true);
  assert.equal(table.rows[0].cells[0].ground, '#4472c4');
  assert.equal(runOf([table], 'Leistung').look.colour, '#ffffff', 'from the table style and the theme');
  assert.equal(table.rows[3].cells[0].across, 2);
  assert.ok(all(doc.footer).includes('office@example.com'));
  assert.ok(!all(doc.footer).some((line) => line.includes('Seite')), 'a page number means nothing on one flowing page');
});

test('a look comes from the styles: based on one another, the document as a whole, the theme', async () => {
  const doc = await made('Contract with everything.docx');
  const title = find(doc.blocks, 'Agreement on works');
  assert.equal(title.level, 1);
  assert.deepEqual([texts(title)[0].look.size, texts(title)[0].look.font], [28, 'Calibri Light']);
  const scope = [...paragraphsOf(doc.blocks)].find((one) => one.level === 2)!;
  assert.deepEqual(texts(scope)[0].look, { colour: '#2f5496', size: 13, font: 'Calibri Light' });
  assert.equal(runOf(doc.blocks, 'ALREADY BIG').look.size, 11);
  assert.equal(find(doc.blocks, 'The works cover').align, 'justify');
  const direct = await body('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:color w:val="FF0000"/><w:sz w:val="40"/><w:b w:val="0"/></w:rPr><w:t>Own</w:t></w:r></w:p>');
  assert.deepEqual([runOf(direct.blocks, 'Own').look.colour, runOf(direct.blocks, 'Own').look.size], ['#ff0000', 20], 'what stands at the words wins');
});

test('notes and lists that go * † ‡ § and then double them', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 8].map((n) => formatNumber(n, 'signs')), ['*', '†', '‡', '§', '**', '§§']);
});

test('lists count by level, start again where they should, and clauses carry their chapter', async () => {
  const doc = await made('Contract with everything.docx');
  const marks = [...paragraphsOf(doc.blocks)].flatMap((one) => (one.mark ? [one.mark.text] : []));
  assert.deepEqual(marks, ['§ 1', '1.1', '1.2', '§ 2', '2.1', '2.2', '1.', 'a)', 'b)', '2.', '1.']);
  assert.deepEqual([formatNumber(4, 'ROMAN'), formatNumber(28, 'letter'), formatNumber(7, 'zero'), formatNumber(0, 'roman')], ['IV', 'bb', '07', '0']);
});

test('tracked changes read as accepted; boxes, controls, maths, symbols and old drawings keep their words', async () => {
  const doc = await made('Contract with everything.docx');
  const lines = all(doc.blocks);
  assert.ok(lines.some((line) => line.includes('The price is 1,000 euros')) && !lines.some((line) => line.includes('900')));
  assert.ok(lines.includes('between Sample Works and the client'), 'a content control gives its words');
  assert.equal(lines.filter((line) => line === 'This stands in a text box.').length, 1, 'a box and its copy for old programs are one');
  const [box] = doc.blocks.filter((block) => block.kind === 'box');
  assert.deepEqual([box.ground, box.edge?.colour], ['#deeaf6', '#2e74b5']);
  assert.ok(lines.includes('☑ I agree  α stands for the angle.'));
  assert.equal(find(doc.blocks, '+b/2').inlines.length, 3);
  assert.equal(find(doc.blocks, 'هذا نص').rtl, true);
  const [beside, plan, hills] = pictures(doc.blocks);
  assert.deepEqual([beside.side, beside.width], ['right', 150]);
  assert.deepEqual([plan.blob, plan.alt], [undefined, 'Floor plan']);
  assert.deepEqual(hills.crop, { left: 0.1, top: 0, right: 0.1, bottom: 0.2 });
  assert.ok(lines.includes('Hours of work') && lines.includes('80.3'), 'a chart is there as its numbers');
  const strange = await body('<w:p><w:unknown><w:r><w:t>inside something new</w:t></w:r></w:unknown></w:p>');
  assert.deepEqual(all(strange.blocks), ['inside something new']);
});

test('merged cells, tables in tables, and a table wider than the page', async () => {
  const [table] = tables((await made('Contract with everything.docx')).blocks);
  assert.equal(table.rows[0].cells[1].across, 2);
  assert.equal(table.rows[1].cells[0].down, 2);
  assert.deepEqual(table.rows.map((row) => row.cells.length), [2, 3, 2, 3]);
  assert.equal(tables(table.rows[3].cells[1].blocks)[0].rows[0].cells.length, 2);
  assert.equal(table.rows[2].cells[1].stand, 'middle');
  const [, hours] = tables((await made('Order form.docx')).blocks);
  assert.equal(hours.widths.length, 14);
});

test('a heading cell that reaches into the rows below keeps its place: the head ends before it', async () => {
  const line = (cells: string[], header = false): string => `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.join('')}</w:tr>`;
  const cell = (text: string, shape = ''): string => `<w:tc><w:tcPr>${shape}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
  const [from, on] = ['<w:vMerge w:val="restart"/>', '<w:vMerge/>'];
  const rowsOf = async (...lines: string[]) => tables((await body(`<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>${lines.join('')}</w:tbl>`)).blocks)[0].rows;
  const reaching = await rowsOf(line([cell('Item', from), cell('Amount')], true), line([cell('', on), cell('100.00')]), line([cell('Rent'), cell('40.00')]));
  assert.equal(reaching[0].cells[0].down, 2);
  assert.equal(headRows(reaching), 0, 'the amount below would slide under "Item"');
  assert.equal(headRows(await rowsOf(line([cell('Item', from), cell('Amount')], true), line([cell('', on), cell('net')], true), line([cell('Rent'), cell('40.00')]))), 2, 'joined within the head: both rows are the head');
  assert.equal(headRows(await rowsOf(line([cell('Year'), cell('2026')], true), line([cell('Item', from), cell('Amount')], true), line([cell('', on), cell('100.00')]))), 1, 'only the row that reaches down leaves the head');
  assert.equal(headRows(await rowsOf(line([cell('Item'), cell('Amount')], true))), 0, 'a table of headers only has no head');
});

test('a table of contents leads to its headings, notes to their marks, and an unsafe link nowhere', async () => {
  const doc = await made('Contract with everything.docx');
  const entry = find(doc.blocks, 'Scope\t1');
  assert.deepEqual(texts(entry).map((run) => run.link), ['#_Toc1', '#_Toc1']);
  const spots = [...paragraphsOf(doc.blocks)].flatMap((one) => one.inlines.flatMap((inline) => (inline.kind === 'spot' ? [inline.name] : [])));
  assert.deepEqual(spots, ['_Toc1', '_Toc2', '_Toc3'], 'and a spot nothing leads to is gone');
  assert.equal(runOf(doc.blocks, 'example.com/plans').link, 'https://example.com/plans?a=1&b=2');
  assert.equal(runOf(doc.blocks, 'Write to us').link, 'mailto:office@example.com');
  assert.equal(runOf(doc.blocks, 'this one').link, undefined);
  assert.deepEqual(doc.notes.map((note) => [note.kind, note.mark]), [['foot', '1'], ['comment', '1']]);
  assert.equal(all(doc.notes[0].blocks)[0], 'Counted from the day of the invoice.');
  assert.match(all(doc.notes[1].blocks)[0], /^Reader: Is this price final\?$/);
  assert.deepEqual([all(doc.header), all(doc.elsewhere)], [['Draft of 24 December'], ['Agreement on works, sheet for all pages']]);
  for (const bad of ['javascript:alert(1)', 'file:///c:/x', 'data:text/html,x', ' java\nscript:x', '\\\\server\\x', '']) assert.equal(safeLink(bad), undefined, bad);
  assert.equal(safeLink('www.example.com/a'), 'https://www.example.com/a');
  // a computer's name has at most 63 letters from dot to dot and 253 in all; how long the rest of an address is does not matter
  const [part, whole] = ['a'.repeat(63), `${'a.'.repeat(120)}example.com`];
  for (const good of [`https://${part}.com/`, `https://${whole}/`, `https://example.com/${'a'.repeat(900)}?b=c.${'d'.repeat(900)}`, `https://${'u'.repeat(80)}@example.com/`]) assert.equal(safeLink(good), good);
  for (const bad of [`https://a${part}.com/`, `www.a${part}.com`, `https://ab${whole}.org/`, `http:\\\\a${part}.com`]) assert.equal(safeLink(bad), undefined);
});

test('nothing outside the file is asked for, and no strange value gets through', async () => {
  const far = await body('<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1270000" cy="1270000"/><wp:docPr id="1" name="p" descr="Far away"/><a:graphic><a:graphicData uri="p"><pic:pic><pic:blipFill><a:blip r:link="web"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>', [['web', 'image', 'https://example.com/pixel.png']]);
  assert.deepEqual(pictures(far.blocks).map((one) => [one.blob, one.alt]), [[undefined, 'Far away']]);
  const odd = await body('<w:p><w:r><w:rPr><w:color w:val="red;background:url(x)"/><w:sz w:val="-4"/><w:rFonts w:ascii="x&quot;;}"/></w:rPr><w:t>odd</w:t></w:r></w:p>');
  const { look } = runOf(odd.blocks, 'odd');
  assert.equal(look.colour, undefined);
  assert.equal(fontOf(look.font), undefined);
  assert.deepEqual([hexColour('FF0000'), hexColour('#f0a'), hexColour('auto'), hexColour('url(x)')], ['#ff0000', '#ff00aa', undefined, undefined]);
});

test('a damaged, a protected, an empty and a not yet readable file each say so in plain words', async () => {
  const [damaged, locked] = ['Damaged.docx', 'Protected.docx'].map((name) => files().find((file) => file.name === name)!.bytes);
  await refuses('Damaged.docx', damaged, /^The file is damaged\.$/);
  await refuses('Protected.docx', locked, /^It is protected with a password\.$/);
  await refuses('nothing.docx', new Uint8Array(), /^The file is empty\.$/);
  await refuses('noise.docx', new Uint8Array(900).fill(7), /^The file is damaged\.$/);
});

test('a note that brings its own sign takes no number, however the sign is written', async () => {
  const ref = (id: number, own = '') => `<w:footnoteReference ${own && 'w:customMarkFollows="1" '}w:id="${id}"/>${own}`;
  const star = '<w:sym w:font="Symbol" w:char="F02A"/>';
  const marks = async (own: string) => {
    const doc = await body(`<w:p><w:r><w:t>a</w:t>${ref(1)}</w:r><w:r><w:t>b</w:t>${ref(2, own)}</w:r><w:r>${ref(3)}<w:t>c</w:t></w:r></w:p>`);
    return [doc.notes.map((one) => one.mark).join(' '), all(doc.blocks).join()];
  };
  assert.deepEqual(await marks(star), ['1 ∗ 2', 'abc']);
  assert.deepEqual(await marks('<w:t>*</w:t>'), ['1 * 2', 'abc']);
  assert.deepEqual(await marks(`<w:t>(</w:t>${star}<w:t>)</w:t>`), ['1 (∗) 2', 'abc']);
  assert.deepEqual(await marks('<w:tab/>'), ['1 * 2', 'abc']); // a sign that is not there
  assert.deepEqual(await marks(`${star}<w:footnoteReference w:id="4"/>`), ['1 ∗ 2 3', 'abc']);
});

test('each section of a document counts its notes in its own way', async () => {
  type Kind = 'foot' | 'end';
  const refs = (kind: Kind, ...ids: number[]) => ids.map((id) => `<w:r><w:${kind}noteReference w:id="${id}"/></w:r>`).join('');
  const so = (kind: Kind, says: Record<string, string | number>) => `<w:${kind}notePr>${Object.entries(says).map(([what, value]) => `<w:${what} w:val="${value}"/>`).join('')}</w:${kind}notePr>`;
  // a section says how it counts in its last paragraph, which may hold notes too, or at the end of the text
  const last = (inner: string, says: string) => `<w:p><w:pPr><w:sectPr>${says}</w:sectPr></w:pPr>${inner}</w:p>`;
  const marks = async (second: string, third: string, settings = '') => {
    const xml = last(refs('foot', 1, 2) + refs('end', 1), so('foot', { numFmt: 'lowerLetter' }) + so('end', { numFmt: 'decimal' }))
      + `<w:p>${refs('foot', 3)}</w:p>${last(refs('foot', 4) + refs('end', 2), second)}<w:p>${refs('foot', 5)}</w:p><w:sectPr>${third}</w:sectPr>`;
    const data = `<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${settings}</w:settings>`;
    return (await body(xml, [['s4', 'settings', 'settings.xml']], [{ name: 'settings.xml', data }])).notes.map((one) => one.mark).join(' ');
  };
  assert.equal(await marks('', ''), 'a b 1 3 4 ii 5');
  assert.equal(await marks(so('foot', { numStart: 6 }), so('foot', { numRestart: 'eachSect' })), 'a b 1 8 9 ii 1');
  assert.equal(await marks('', so('foot', { numRestart: 'eachSect', numStart: 4, numFmt: 'upperRoman' })), 'a b 1 3 4 ii IV');
  // what a section does not say, the settings of the document do
  assert.equal(await marks(so('end', { numStart: 3 }), '', so('foot', { numRestart: 'eachSect', numFmt: 'upperLetter' })), 'a b 1 A B iv A');
  assert.equal(await marks('', '', so('foot', { numRestart: 'eachPage', numStart: 'x' })), 'a b 1 3 4 ii 5');

  // a section that ends inside a content control, and the end of one behind the place where the text is cut
  const again = so('foot', { numRestart: 'eachSect' });
  const held = await body(`<w:sdt><w:sdtPr/><w:sdtContent>${last(refs('foot', 1, 2), again)}</w:sdtContent></w:sdt><w:p>${refs('foot', 3)}</w:p><w:sectPr>${again}</w:sectPr>`);
  assert.deepEqual([held.notes.map((one) => one.mark).join(' '), held.blocks.map((one) => one.kind).join(' ')], ['1 2 1', 'paragraph page paragraph']);
  const long = await body(`<w:p>${refs('foot', 1, 2)}</w:p>${line('x').repeat(WORD_LIMITS.blocks + 5)}<w:sectPr>${so('foot', { numFmt: 'upperRoman', numStart: 5 })}</w:sectPr>`);
  assert.deepEqual([long.cut, long.blocks.length, long.notes.map((one) => one.mark).join(' ')], [true, WORD_LIMITS.blocks, 'V VI']);
});

test('a very long document is shown to its limit and says that it goes on', async () => {
  const doc = await made('Very long.docx');
  assert.equal(doc.cut, true);
  assert.equal(doc.blocks.length, WORD_LIMITS.blocks);
  const parts = partsOf(doc.blocks);
  assert.equal(parts.length, 100);
  assert.equal(parts.reduce((sum, part) => sum + part.length, 0), WORD_LIMITS.blocks, 'no part loses a line');
});

test('a paragraph without end is drawn as several, and no letter is lost', () => {
  const look = {};
  const sum = (blocks: Block[]) => all(blocks).join('');
  const long = paragraph([{ kind: 'text', text: 'word '.repeat(90_000), look }, { kind: 'gap' }, { kind: 'text', text: 'x'.repeat(150_000), look }], { mark: { text: '1.', look }, align: 'end' });
  const parts = partsOf([paragraph([{ kind: 'text', text: 'before', look }]), long]);
  const [, ...cut] = parts.flat();
  assert(parts.length > 1 && cut.every((block) => block.kind === 'paragraph' && wordsOf(block).length <= 200_000 && block.align === 'end'));
  assert.equal(sum(cut), wordsOf(long));
  assert.deepEqual(cut.map((block) => block.kind === 'paragraph' && !!block.mark), cut.map((_, i) => i === 0), 'it has one number');
  assert(all(cut).slice(0, 4).every((text) => text.endsWith('word ')), 'a word stays whole where there is a space');
  // a letter that takes two places is never cut in half, and many short pieces are too many for one paragraph as well
  const faces = partsOf([paragraph([{ kind: 'text', text: `a${'😀'.repeat(60_000)}`, look }])]).flat();
  assert(faces.length === 2 && all(faces).every((text) => text.isWellFormed()));
  const pieces = partsOf([paragraph(Array.from({ length: 5_000 }, (_, i): Inline => ({ kind: 'text', text: `${i} `, look: { bold: i % 2 === 0 } })))]).flat();
  assert.deepEqual(pieces.map((block) => block.kind === 'paragraph' && block.inlines.length), [2_000, 2_000, 1_000]);
});

const line = (text: string): string => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const inCells = (rows: string[]): string => `<w:tbl>${rows.map((inside) => `<w:tr><w:tc>${inside}</w:tc></w:tr>`).join('')}</w:tbl>`;

test('deep nesting ends in words, not in a crash: each level keeps its own', async () => {
  const deep = 2_000;
  const doc = await body(`${Array.from({ length: deep }, (_none, level) => `<w:tbl><w:tr><w:tc>${line(`level ${level}`)}`).join('')}${'</w:tc></w:tr></w:tbl>'.repeat(deep)}`);
  assert.deepEqual(all(doc.blocks).filter(Boolean), Array.from({ length: deep }, (_none, level) => `level ${level}`));
  assert.equal(doc.cut, undefined);
});

test('a limit reached inside a table keeps what was read before it', async () => {
  const text = Array.from({ length: WORD_LIMITS.blocks + 5 }, (_none, index) => line(`line ${index}`));
  const oneCell = await body(inCells([text.join('')]));
  assert.deepEqual([oneCell.cut, oneCell.blocks.length], [true, WORD_LIMITS.blocks], 'a document that stands in one plain cell is the document');
  const half = await body(inCells([line('above'), text.join(''), line('never reached')]));
  const [table] = tables(half.blocks);
  assert.deepEqual([half.cut, table.rows.length, all(table.rows[0].cells[0].blocks)], [true, 2, ['above']]);
  const row = (cell: string): string => `<w:tr>${cell.repeat(60)}</w:tr>`;
  const cells = await body(`<w:tbl>${row(`<w:tc>${line('x')}</w:tc>`)}${row('<w:tc/>').repeat(WORD_LIMITS.cells / 60)}</w:tbl>`);
  const [grid] = tables(cells.blocks);
  assert.deepEqual([cells.cut, grid.rows.length, all(grid.rows[0].cells[59].blocks)], [true, WORD_LIMITS.cells / 60, ['x']], 'more cells than fit');
});

test('what is looked at in one document has an end, and the reader hears of it', async () => {
  const xml = `<w:body>${'<w:p><w:r/></w:p>'.repeat(50)}</w:body>`;
  startLooking();
  const [one] = treesIn(xml);
  const seen = (looks?: number) => { startLooking(looks); return [[...elems(one)].length, endedEarly()]; };
  assert.deepEqual([seen(50), seen(20), seen()], [[50, false], [20, true], [50, false]]);
  startLooking(500);
  const some = [...treesIn(xml, 'w:body')].length;
  assert(some > 0 && some < 50 && endedEarly(), 'reading the tags counts as well');
  startLooking();
  // one paragraph with more in it than a tree holds
  const long = await body(`${line('above')}<w:p><w:r><w:t>it begins</w:t></w:r>${'<w:r/>'.repeat(450_000)}</w:p>${line('below')}`);
  assert.deepEqual([all(long.blocks), long.cut], [['above', 'it begins'], true]);
  const next = await body(line('the next document'));
  assert.deepEqual([all(next.blocks), next.cut], [['the next document'], undefined]);
});

test('elements keep their order however many others stand around them', async () => {
  startLooking();
  const [one] = treesIn('<a><b n="1"><b n="2"/><c><b n="3"/></c></b><d/><b n="4"/></a>');
  const numbers = (list: Iterable<Parameters<typeof said>[0]>) => [...list].map((of) => said(of, 'n')).join(' ');
  assert.equal(numbers(deep(one, 'b')), '1 2 3 4');
  assert.equal(numbers(unwrapped(elems(one, 'b'), (of) => of.name === 'c' || said(of, 'n') === '1')), '2 3 4');
  const held = (levels: number, inside: string) => '<w:sdt><w:sdtContent>'.repeat(levels) + inside + '</w:sdtContent></w:sdt>'.repeat(levels);
  const doc = await body(`${line('first')}${held(60, `${line('second')}${held(20, line('third'))}${line('fourth')}`)}${line('fifth')}`);
  assert.deepEqual(all(doc.blocks), ['first', 'second', 'third', 'fourth', 'fifth']);
  assert.deepEqual([...xmlTokens('<a>1 <<< 2 <<b/>')].map((token) => (token.kind === 'text' ? token.text : token.name)), ['a', '1 ', ' 2 ', 'b']);
});

test('behind the place where a text is cut, the end of its section is looked for only so far', async () => {
  const notes = '<w:p><w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>';
  const doc = await body(`${notes}${line('x').repeat(WORD_LIMITS.blocks + 20_005)}<w:sectPr><w:footnotePr><w:numFmt w:val="upperRoman"/></w:footnotePr></w:sectPr>`);
  assert.deepEqual([doc.cut, doc.blocks.length, doc.notes.map((note) => note.mark).join(' ')], [true, WORD_LIMITS.blocks, '1 2']);
});

test('a style has all it builds on, however long the way; a name nobody defined is the usual one', async () => {
  const style = (kind: string, id: string, on: string, inside: string, more = '') => `<w:style w:type="${kind}"${more} w:styleId="${id}">${on && `<w:basedOn w:val="${on}"/>`}${inside}</w:style>`;
  const size = (half: number) => `<w:rPr><w:sz w:val="${half}"/></w:rPr>`;
  const colour = (value: string) => `<w:rPr><w:color w:val="${value}"/></w:rPr>`;
  const row = (kind: string, value: string) => `<w:tblStylePr w:type="${kind}">${colour(value)}</w:tblStylePr>`;
  const data = `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${style('paragraph', 'Usual', '', size(30), ' w:default="1"')}${style('paragraph', 's0', '', colour('00FF00'))}`
    + Array.from({ length: 100 }, (_none, index) => style('paragraph', `s${index + 1}`, `s${index}`, index === 98 ? size(50) : '')).join('')
    + style('paragraph', 'here', 'there', size(40)) + style('paragraph', 'there', 'here', colour('0000FF'))
    + style('table', 'under', '', row('firstRow', 'FF0000') + row('lastRow', '00FF00') + row('of no kind', '123456')) + style('table', 'over', 'under', row('lastRow', '0000FF')) + '</w:styles>';
  const styled = (id: string, text: string) => `<w:p><w:pPr><w:pStyle w:val="${id}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const table = `<w:tbl><w:tblPr><w:tblStyle w:val="over"/><w:tblLook w:val="0060"/></w:tblPr>${['top', 'middle', 'foot'].map((text) => `<w:tr><w:tc>${line(text)}</w:tc></w:tr>`).join('')}</w:tbl>`;
  const doc = await body(styled('s100', 'far') + styled('nobody', 'unknown') + styled('there', 'circle') + table, [], [{ name: 'styles.xml', data }]);
  const look = (text: string) => { const { colour: of, size: points } = runOf(doc.blocks, text).look; return [of, points]; };
  assert.deepEqual(['far', 'unknown', 'circle'].map(look), [['#00ff00', 25], [undefined, 15], ['#0000ff', 20]]);
  assert.deepEqual(['top', 'middle', 'foot'].map((text) => look(text)[0]), ['#ff0000', undefined, '#0000ff']);
});

test('a page break behind many places to jump to, and a long comment with its author', async () => {
  const many = 150_000;
  const doc = await body(`<w:p>${'<w:bookmarkStart w:name="a"/>'.repeat(many)}<w:r><w:br w:type="page"/></w:r><w:r><w:t>after</w:t></w:r></w:p><w:p><w:r><w:commentReference w:id="1"/></w:r></w:p>`, [['c1', 'comments', 'comments.xml']],
    [{ name: 'comments.xml', data: `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1" w:author="Ada"><w:p><w:r>${'<w:br/>'.repeat(many)}<w:t>said</w:t></w:r></w:p></w:comment></w:comments>` }]);
  assert(all(doc.blocks).includes('after'));
  const [said] = all(doc.notes[0].blocks);
  assert(said.startsWith('Ada: ') && said.endsWith('said'));
});

test('a line at the foot of the pages goes only when it is nothing but a page number', async () => {
  const foot = async (text: string): Promise<string[]> => {
    const field = '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
    const data = `<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t xml:space="preserve">${text} </w:t></w:r>${field}<w:r><w:t xml:space="preserve"> of 9</w:t></w:r></w:p></w:ftr>`;
    return all((await body(`${line('Text')}<w:sectPr><w:footerReference w:type="odd" r:id="f1"/></w:sectPr>`, [['f1', 'footer', 'footer1.xml']], [{ name: 'footer1.xml', data }])).footer);
  };
  assert.deepEqual([await foot('Page'), await foot('– Seite'), await foot('Nr. 7 Mai')], [[], [], ['Nr. 7 Mai 2 of 9']]);
});

test('a broken file keeps its words: two bodies, and a field that never ends', async () => {
  assert.deepEqual(all((await body(`${line('one')}</w:body><w:body>${line('two')}`)).blocks), ['one', 'two']);
  const mark = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const words = '<w:r><w:t>words</w:t></w:r>';
  const code = '<w:r><w:instrText> IF 1 </w:instrText></w:r>';
  assert.deepEqual(all((await body(`<w:p>${mark('begin')}${code}${words}</w:p>${line('after')}`)).blocks), ['words', 'after']);
  assert.deepEqual(all((await body(`<w:p>${mark('begin')}${code}${words}${mark('separate')}<w:r><w:t>result</w:t></w:r>${mark('end')}</w:p>`)).blocks), ['result'], 'in a whole field they are its code');
});

test('ink that would vanish on its ground gets one that can be read', () => {
  const usual = { size: 11, font: 'Calibri' };
  assert.equal(readable('#ffffff', '#ffffff'), undefined);
  assert.equal(readable('#2f5496', '#ffffff'), '#2f5496');
  assert.equal(readable('#111111', '#000000'), undefined);
  assert.deepEqual(groundStyle('#1f3a5f'), { backgroundColor: '#1f3a5f', color: '#ffffff' });
  assert.deepEqual(groundStyle('red'), {});
  assert.deepEqual(runStyle({ size: 11, font: 'Calibri' }, usual, usual, '#ffffff'), {}, 'as usual needs no style');
  assert.deepEqual(runStyle({ bold: true, size: 22, font: 'Times New Roman', underline: true, strike: true }, usual, usual, '#ffffff'), { '--word-k': '2', fontFamily: '"Times New Roman", serif', fontWeight: '700', textDecorationLine: 'underline line-through' });
  assert.equal(fontOf('Arial"; } body {'), undefined);
  assert.deepEqual(paragraphStyle(paragraph([], { indent: 1e9, first: Number.NaN, after: 8 }), false), { '--word-in': '500', '--word-after': '8' });
});

test('the size most letters have is the usual one', () => {
  const doc = newDocument();
  const line = (text: string, size: number): Paragraph => { const one = paragraph(); addText(one.inlines, text, { size, font: 'Georgia' }); return one; };
  doc.blocks = [line('Big', 30), line('the long text of the document', 10)];
  assert.deepEqual(usualOf(doc), { size: 10, font: 'Georgia' });
  assert.deepEqual(commonLook(doc.blocks[0] as Paragraph), { size: 30, font: 'Georgia' });
  assert.deepEqual(usualOf(newDocument()), { size: 11, font: undefined });
});

test('a table that only sets text side by side is known from one with lines', async () => {
  assert.equal(isLayout(tables((await made('CV.docx')).blocks)[0].rows), true);
  assert.equal(isLayout(tables((await made('Offer letter.docx')).blocks)[0].rows), false);
  assert.equal(isLayout(tables((await made('Order form.docx')).blocks)[1].rows), false);
});

test('empty lines that pushed text to a new page go, and a part is found by what stands in it', () => {
  const line = (text: string, ...more: Inline[]): Paragraph => paragraph([{ kind: 'text', text, look: {} }, ...more]);
  const blank = (): Paragraph => paragraph();
  const page: Block = { kind: 'page' };
  assert.deepEqual(tidy([blank(), line('a'), ...Array.from({ length: 30 }, blank), page, page, line('b'), blank(), blank(), blank(), line('c'), blank(), page]).map((block) => (block.kind === 'paragraph' ? wordsOf(block) : block.kind)), ['a', 'page', 'b', '', '', 'c']);
  const parts = [[line('a', { kind: 'spot', name: 'here' })], [line('b', { kind: 'note', note: 4 })]];
  assert.deepEqual([spotKey('here'), markKey(4), noteKey(4), spotKey('gone')].map((key) => partWith(parts, key)), [0, 1, 1, -1]);
  assert.deepEqual(parts.map(notesIn), [[], [4]]);
});
