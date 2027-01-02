// Word documents in the Media tab (24.12.2026): the reader against the made files of word-files.ts and against small bodies that hold
// one thing each, then the pure half of the page: which look a value of the file becomes, and how a long document is cut in parts.
// Owns: these assertions only. Never: a page – the lab photographs that.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { deep } from '../../../../src/ui/workspace/file-view/word/docx/xml-tree.ts';
import { fontOf } from '../../../../src/ui/workspace/file-view/word/looks.ts';
import { WORD_LIMITS, hexColour, paragraphsOf, safeLink, wordsOf, type Block, type FlowDocument, type Inline, type Paragraph, type Picture, type Table } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { formatNumber } from '../../../../src/ui/workspace/file-view/word/numbers.ts';
import { parseWord } from '../../../../src/ui/workspace/file-view/word/parse.ts';
import { partsOf } from '../../../../src/ui/workspace/file-view/word/parts.ts';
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

test('a very long document is shown to its limit and says that it goes on', async () => {
  const doc = await made('Very long.docx');
  assert.equal(doc.cut, true);
  assert.equal(doc.blocks.length, WORD_LIMITS.blocks);
  const parts = partsOf(doc.blocks);
  assert.equal(parts.length, 100);
  assert.equal(parts.reduce((sum, part) => sum + part.length, 0), WORD_LIMITS.blocks, 'no part loses a line');
});

const line = (text: string): string => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
test('deep nesting ends in words, not in a crash: each level keeps its own', async () => {
  const deep = 2_000;
  const doc = await body(`${Array.from({ length: deep }, (_none, level) => `<w:tbl><w:tr><w:tc>${line(`level ${level}`)}`).join('')}${'</w:tc></w:tr></w:tbl>'.repeat(deep)}`);
  assert.deepEqual(all(doc.blocks).filter(Boolean), Array.from({ length: deep }, (_none, level) => `level ${level}`));
  assert.equal(doc.cut, undefined);
});

test('a broken file keeps its words: two bodies, and a field that never ends', async () => {
  assert.deepEqual(all((await body(`${line('one')}</w:body><w:body>${line('two')}`)).blocks), ['one', 'two']);
  const mark = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const words = '<w:r><w:t>words</w:t></w:r>';
  const code = '<w:r><w:instrText> IF 1 </w:instrText></w:r>';
  assert.deepEqual(all((await body(`<w:p>${mark('begin')}${code}${words}</w:p>${line('after')}`)).blocks), ['words', 'after']);
  assert.deepEqual(all((await body(`<w:p>${mark('begin')}${code}${words}${mark('separate')}<w:r><w:t>result</w:t></w:r>${mark('end')}</w:p>`)).blocks), ['result'], 'in a whole field they are its code');
});
