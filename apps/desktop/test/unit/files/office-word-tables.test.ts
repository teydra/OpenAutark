// Word tables as text (files/office.ts): a row deleted with tracked changes is gone, and a value
// stays under its heading when cells before it are merged or the row starts further right.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { zip } from './office-fixture.ts';

const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const tc = (text: string, props = '') => `<w:tc><w:tcPr>${props}</w:tcPr>${p(text)}</w:tc>`;
const tr = (cells: string[], props = '') => `<w:tr><w:trPr>${props}</w:trPr>${cells.join('')}</w:tr>`;
const span = (n: number | string) => `<w:gridSpan w:val="${n}"/>`;
const gone = '<w:del w:id="7" w:author="Jo"/>';

async function table(...rows: string[]): Promise<string[]> {
  const body = `<w:document xmlns:w="w"><w:body><w:tbl>${rows.join('')}</w:tbl></w:body></w:document>`;
  return (await officeText(zip([{ name: 'word/document.xml', data: body }]), 'docx')).split('\n');
}

test('a row deleted in its row properties is left out; a deletion inside a kept cell is not the row', async () => {
  const marked = '<w:tc><w:p><w:pPr><w:rPr><w:del w:id="8"/></w:rPr></w:pPr><w:r><w:t>Pay 100</w:t></w:r><w:del><w:r><w:delText> old</w:delText></w:r></w:del></w:p></w:tc>';
  assert.deepEqual(await table(tr([tc('Pay 900')], gone), tr([marked])), ['| Pay 100 |']);
  const nested = `<w:tc><w:tbl>${tr([tc('Old fee')], gone)}${tr([tc('New fee')])}</w:tbl><w:p/></w:tc>`;
  const out = (await table(tr([nested, tc('50')]))).join('\n'); // how the inner pipes are written is not this test's
  assert.ok(out.includes('New fee') && !out.includes('Old fee'), out);
});

test('merged cells keep the later values under their headings', async () => {
  const head = tr([tc('Item'), tc('Discount'), tc('Price')]);
  assert.deepEqual(await table(head, tr([tc('Bundle', span(2)), tc('400')]), tr([tc('Desk'), tc('5%'), tc('90')])),
    ['| Item | Discount | Price |', '| Bundle |  | 400 |', '| Desk | 5% | 90 |']);
  const changed = `${span(2)}<w:tcPrChange w:id="9"><w:tcPr>${span(3)}</w:tcPr></w:tcPrChange>`;
  assert.deepEqual(await table(head, tr([tc('Bundle', changed), tc('400')])), ['| Item | Discount | Price |', '| Bundle |  | 400 |'], 'the old span of a tracked change is not the span');
  assert.deepEqual(await table(head, tr([tc('5%'), tc('90')], '<w:gridBefore w:val="1"/>')), ['| Item | Discount | Price |', '|  | 5% | 90 |']);
});

test('a span beyond the padded width is marked, and a nonsense span does not lose the document', async () => {
  assert.deepEqual(await table(tr([tc('All', span(5_000_000)), tc('400')])), ['| All [spans 5000000 columns] | 400 |']);
  assert.deepEqual(await table(tr([tc('A', span(-3)), tc('B', span('x'))], '<w:gridBefore w:val="-2"/>')), ['| A | B |']);
});
