// Word runs as text (files/office.ts): a nonbreaking hyphen stays in an identifier, and the old
// properties of a tracked paragraph change do not override the current ones.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { zip } from './office-fixture.ts';

async function word(body: string): Promise<string> {
  const xml = `<w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`;
  return officeText(zip([{ name: 'word/document.xml', data: xml }]), 'docx');
}
const para = (text: string, props = '') => `<w:p>${props}<w:r><w:t>${text}</w:t></w:r></w:p>`;

test('a nonbreaking hyphen between two runs of text is kept as U+2011', async () => {
  assert.equal(await word(para('AB</w:t><w:noBreakHyphen/><w:t>123')), 'AB\u2011123');
});

test('the old paragraph properties of a tracked change do not win over the current ones', async () => {
  const old = (inner: string) => `<w:pPrChange w:id="1" w:author="Jo"><w:pPr>${inner}</w:pPr></w:pPrChange>`;
  assert.equal(await word(para('Details', `<w:pPr><w:outlineLvl w:val="2"/>${old('<w:outlineLvl w:val="0"/>')}</w:pPr>`)), '### Details');
  assert.equal(await word(para('Item', `<w:pPr>${old('<w:numPr><w:ilvl w:val="0"/></w:numPr>')}</w:pPr>`)), 'Item');
  assert.equal(await word(para('Plain', `<w:pPr>${old('<w:outlineLvl w:val="1"/>')}</w:pPr>`)), 'Plain');
  assert.equal(await word(para('Details', '<w:pPr><w:outlineLvl w:val="2"/></w:pPr>')), '### Details');
});
