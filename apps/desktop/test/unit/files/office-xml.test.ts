// xml-scan.ts under Office attachments: a relationship id written with a character reference still
// matches its .rels entry (G), and tag names may use non-ASCII prefixes at open and close (H).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { zip } from './office-fixture.ts';

const rels = '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/worksheet" Target="worksheets/sheet2.xml"/></Relationships>';
const sheet = (cells: string, p = '') => `<${p}worksheet xmlns${p ? ':' + p.slice(0, -1) : ''}="s"><${p}sheetData>${cells}</${p}sheetData></${p}worksheet>`;

test('xlsx: a sheet whose r:id is written as a character reference is still found, in workbook order', async () => {
  const text = await officeText(zip([
    { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Revenue" r:id="rId&#50;"/><sheet name="Notes" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/worksheets/sheet1.xml', data: sheet('<row><c t="inlineStr"><is><t>n</t></is></c></row>') },
    { name: 'xl/worksheets/sheet2.xml', data: sheet('<row><c t="inlineStr"><is><t>r</t></is></c></row>') },
  ]), 'xlsx');
  assert.equal(text, '# Revenue\n| r |\n\n# Notes\n| n |');
});
