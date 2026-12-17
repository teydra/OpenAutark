// Shared Office package parts (files/office-package.ts): a part's byte order mark picks its decoding,
// and an output line that overflows the character budget keeps the prefix that still fits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { OFFICE_LIMITS, Out, Package } from '../../../src/runtime/files/office-package.ts';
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

test('a line over the budget keeps its fitting prefix, then the marker', () => {
  const out = new Out();
  out.push('# Sheet');
  assert.throws(() => out.push(`| 900 ${'x'.repeat(OFFICE_LIMITS.chars)}`));
  const text = out.text();
  assert.ok(text.startsWith('# Sheet\n| 900 xxx'));
  assert.equal(text.split('\n[truncated]')[0].length, OFFICE_LIMITS.chars);
  assert.ok(text.endsWith('\n[truncated]'));
});

test('a cut never splits a surrogate pair, and a full budget keeps nothing of the line', () => {
  const out = new Out();
  out.push('a'.repeat(OFFICE_LIMITS.chars - 2)); // room for one more character, which would be half a pair
  assert.throws(() => out.push('😀😀'));
  assert.equal(out.lines.length, 1, 'the half pair is dropped, nothing else of the line fits');
  const full = new Out();
  full.push('a'.repeat(OFFICE_LIMITS.chars));
  assert.throws(() => full.push('b'));
  assert.equal(full.lines.length, 1);
  assert.ok(full.truncated);
});
