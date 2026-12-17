// Where a spreadsheet value lands (files/office-sheets.ts): under its own column or labelled with its
// address beyond the padded columns, and a blank cell stays blank.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { Package } from '../../../src/runtime/files/office-package.ts';
import { xlsx, zip } from './office-fixture.ts';

/** The first sheet's text with `rows` as its sheet data; shared string 0 is 'Region'. */
async function sheet(rows: string): Promise<string> {
  const pkg = new Package(xlsx());
  const entries = [];
  for (const name of pkg.entries.keys()) {
    entries.push({ name, data: name === 'xl/worksheets/sheet1.xml' ? `<worksheet><sheetData>${rows}</sheetData></worksheet>` : (await pkg.part(name))! });
  }
  return (await officeText(zip(entries), 'xlsx')).split('\n\n')[0].replace('# Revenue\n', '');
}
const inline = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;

test('xlsx: a cell beyond the padded columns keeps its address instead of moving under another heading', async () => {
  assert.equal(await sheet(`<row>${inline('A1', 'Item')}${inline('B1', 'Paid')}</row><row>${inline('A2', 'Desk')}<c r="CW2"><v>900</v></c></row>`),
    '| Item | Paid |\n| Desk |\n[CW2: 900]');
  const [aligned, beyond] = (await sheet('<row><c r="CV1"><v>1</v></c><c r="CW1"><v>2</v></c></row>')).split('\n');
  assert.equal(aligned, `| ${[...Array<string>(99).fill(''), '1'].join(' | ')} |`, 'CV is the last aligned column');
  assert.equal(beyond, '[CW1: 2]');
  assert.equal(await sheet('<row><c r="CW3"><v>7</v></c><c r="CX3" t="s"></c><c r="XFD3"><v>8</v></c></row>'), '[CW3: 7; XFD3: 8]');
});

test('xlsx: a blank cell stays blank, index 0 and boolean 0 are values', async () => {
  assert.equal(await sheet(`<row><c r="A1" t="s"></c><c r="B1" t="b"><v/></c>${inline('C1', 'pending')}</row><row><c r="A2" t="s"><v>0</v></c><c r="B2" t="b"><v>0</v></c></row>`),
    '|  |  | pending |\n| Region | FALSE |');
  assert.equal(await sheet('<row><c><v>1</v></c><c s="2"/><c><v>3</v></c></row>'), '| 1 |  | 3 |', 'also without addresses');
});

test('xlsx: an addressed blank cell holds its column whether self-closing or not, and a distant one allocates nothing', async () => {
  const header = `<row>${inline('A1', 'Paid')}${inline('B1', 'Due')}</row>`;
  assert.equal(await sheet(`${header}<row r="2"><c r="A2"/><c><v>900</v></c></row>`), '| Paid | Due |\n|  | 900 |');
  assert.equal(await sheet(`${header}<row r="2"><c r="A2"></c><c><v>900</v></c></row>`), '| Paid | Due |\n|  | 900 |');
  assert.equal(await sheet(`${header}<row r="2"><c r="C2"/><c r="A2"><v>5</v></c></row>`), '| Paid | Due |\n| 5 |', 'a blank never overwrites or reorders');
  assert.equal(await sheet('<row><c r="XFD1"/></row>'), '# Revenue','a blank beyond the padded columns is nothing');
});

test('xlsx: Excel string escapes are decoded once, in shared and inline text, never in numbers', async () => {
  assert.equal(await sheet(`<row>${inline('A1', 'SKU_x005F_x0041_')}${inline('B1', 'A_x0042_C')}${inline('C1', 'a_x005F_b')}<c r="D1"><v>_x0041_</v></c></row>`),
    '| SKU_x0041_ | ABC | a_b | _x0041_ |');
});
