// Shared Office package parts (files/office-package.ts): a part's byte order mark picks its decoding,
// and an output line that overflows the character budget keeps the prefix that still fits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { Package } from '../../../src/runtime/files/office-package.ts';
import { zip } from './office-fixture.ts';

const xml = (text: string) => `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
const word = (data: Buffer | string) => officeText(zip([{ name: 'word/document.xml', data }]), 'docx');

test('a UTF-16 part is decoded in either byte order; UTF-8 with and without a mark still works', async () => {
  const le = Buffer.from(`\uFEFF<?xml version="1.0" encoding="UTF-16"?>${xml('Grüße 東京')}`, 'utf16le');
  const be = Buffer.from(le).swap16();
  assert.equal(await word(le), 'Grüße 東京');
  assert.equal(await word(be), 'Grüße 東京');
  assert.equal(await word(xml('Grüße 東京')), 'Grüße 東京');
  assert.equal(await word(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(xml('Grüße 東京'))])), 'Grüße 東京');
  const part = await new Package(zip([{ name: 'a.xml', data: be.subarray(0, be.length - 1) }])).part('a.xml');
  assert.ok(part!.startsWith('<?xml'), 'an odd trailing byte does not throw');
});
