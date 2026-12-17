// xml-scan.ts under Office attachments: a relationship id written with a character reference still
// matches its .rels entry (G), and tag names may use non-ASCII prefixes at open and close (H).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { relationshipId, xmlTokens } from '../../../src/runtime/files/xml-scan.ts';
import { zip } from './office-fixture.ts';

const rels = '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/worksheet" Target="worksheets/sheet2.xml"/></Relationships>';
const sheet = (cells: string, p = '') => `<${p}worksheet xmlns${p ? ':' + p.slice(0, -1) : ''}="s"><${p}sheetData>${cells}</${p}sheetData></${p}worksheet>`;

test('relationshipId decodes the attribute once and still ignores namespace declarations and a plain id', () => {
  assert.equal(relationshipId(' name="Revenue" r:id="rId&#50;"'), 'rId2');
  assert.equal(relationshipId(' xmlns:r="x" r:id="a&amp;#50;"'), 'a&#50;');
  assert.equal(relationshipId(' id="7"'), undefined);
});

test('xlsx: a sheet whose r:id is written as a character reference is still found, in workbook order', async () => {
  const text = await officeText(zip([
    { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Revenue" r:id="rId&#50;"/><sheet name="Notes" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/worksheets/sheet1.xml', data: sheet('<row><c t="inlineStr"><is><t>n</t></is></c></row>') },
    { name: 'xl/worksheets/sheet2.xml', data: sheet('<row><c t="inlineStr"><is><t>r</t></is></c></row>') },
  ]), 'xlsx');
  assert.equal(text, '# Revenue\n| r |\n\n# Notes\n| n |');
});

test('tags with a non-ASCII prefix are tokens at open and close; a lone "<" or a bare number start is still no tag', () => {
  const tokens = [...xmlTokens('<表:row a="1"><表:v>5</表:v></表:row> 1 < 2 <3>')];
  assert.deepEqual(tokens.slice(0, 5).map((t) => (t.kind === 'text' ? t.text : `${t.kind}:${t.name}`)), ['open:表:row', 'open:表:v', '5', 'close:表:v', 'close:表:row']);
  assert.ok(tokens.slice(5).every((t) => t.kind === 'text'), 'the rest stays text');
});

test('xlsx: every worksheet tag under a non-ASCII prefix still yields its cells', async () => {
  const text = await officeText(zip([
    { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Revenue" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/worksheets/sheet1.xml', data: '<表:worksheet xmlns:表="s"><表:sheetData><表:row><表:c r="A1" t="inlineStr"><表:is><表:t>Region</表:t></表:is></表:c><表:c r="C1"><表:v>9</表:v></表:c></表:row></表:sheetData></表:worksheet>' },
  ]), 'xlsx');
  assert.equal(text, '# Revenue\n| Region |  | 9 |');
});
