// RTF through the same file choice as the page. Byte cases exercise group boundaries that a search for control words misses.
// Owns: checks on the document a person reads. Never: needs a browser or a word processor.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { paragraphsOf, WORD_LIMITS, wordsOf, type Block } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { parseWord } from '../../../../src/ui/workspace/file-view/word/parse.ts';
import { readRtf } from '../../../../src/ui/workspace/file-view/word/rtf.ts';
import { files, rtf } from './rtf-files.ts';

const examples = files();
const read = (index: number) => {
  const { bytes, name, mime } = examples[index];
  return parseWord(bytes, { name, mime, blob: new Blob([bytes]) });
};
const raw = String.raw;
const words = (blocks: Block[]) => [...paragraphsOf(blocks)].map(wordsOf).join('\n');

test('An ordinary letter and a formatted order keep the writing, list, margins and cells', async () => {
  assert.equal(words((await read(1)).blocks), 'Invitation\nPlease join us in the studio.');
  const doc = await read(0);
  assert.equal(words(doc.header), 'OPEN STUDIO\t08');
  assert.equal(words(doc.footer), 'Prepared for the workshop');
  assert.equal(words(doc.blocks), 'Materials order\nOrder for the summer course in Köln.\nItem\nBoxes\nPaper\n12\nInk\n4\n1. Check stock.\n2. Deliver by Friday.\nView order');
  const table = doc.blocks.find((block) => block.kind === 'table');
  assert.ok(table?.rows[0].header);
  assert.deepEqual(table.widths, [155, 75]);
  assert.equal(table.rows.length, 3);
  const runs = [...paragraphsOf(doc.blocks)].flatMap((p) => p.inlines);
  const title = runs.find((run) => run.kind === 'text' && run.text === 'Materials order');
  assert.ok(title?.kind === 'text' && title.look.bold && title.look.size === 20 && title.look.font === 'Georgia' && title.look.colour === '#174d72');
  assert.ok(runs.some((run) => run.kind === 'text' && run.text === 'Friday' && run.look.ground === '#faf0c8'));
  assert.ok(runs.some((run) => run.kind === 'picture' && run.picture.blob?.type === 'image/png' && run.picture.width === 34));
  assert.ok(runs.some((run) => run.kind === 'text' && run.link === 'https://example.org/orders'));
  assert.ok(!doc.cut);
});

test('A mail returns only visible text, without markup, style or the alternate text', async () => {
  assert.equal(words((await read(2)).blocks), 'New & revised\nMeet at 5.');
});

test('A character may take several bytes; Unicode fallback counts bytes and control symbols, not braces', async () => {
  const doc = await readRtf(rtf(raw`{\rtf1\ansi\ansicpg1251{\fonttbl{\f0 Plain;}{\f1\fcharset128 East;}}
\'cf\'f0{\f1 \'82\'a0}\uc2\u945\'61?{\uc1\u946\~}\u947xx\uc0\u-10179\u-8704!}`));
  assert.equal(words(doc.blocks), 'Прあαβγ😀!');
});

test('Binary picture bytes may include braces, a slash and a zero; unsupported pictures still have a place', async () => {
  const bin = '\xff\xd8\xff}\\{\0';
  const doc = await readRtf(rtf(raw`{\rtf1{\pict\jpegblip\bin7 ` + bin + raw`}{\pict\wmetafile8 010203}after}`));
  assert.equal(words(doc.blocks), 'after');
  const p = doc.blocks[0];
  assert.ok(p.kind === 'paragraph');
  const [first, second] = p.inlines;
  assert.ok(first.kind === 'picture' && first.picture.blob?.type === 'image/jpeg');
  assert.deepEqual(new Uint8Array(await first.picture.blob.arrayBuffer()), rtf(bin));
  assert.ok(second.kind === 'picture' && !second.picture.blob);
});

test('A hidden destination, a counted binary field and an unsafe field cannot turn into text or a link', async () => {
  const doc = await readRtf(rtf(raw`{\rtf1{\*\private\bin4 }\\{}{\field{\*\fldinst HYPERLINK "javascript:alert(1)"}{\fldrslt Result}}{\deleted old}{\v hidden}\{ok\}}`));
  assert.equal(words(doc.blocks), 'Result{ok}');
  const p = doc.blocks[0];
  assert.ok(p.kind === 'paragraph' && p.inlines.every((run) => run.kind === 'text' && !run.link));
});

test('Truncated files are refused; extreme depth recovers the following words and reports the gap', async () => {
  await assert.rejects(read(3), CannotShow);
  await assert.rejects(readRtf(rtf(raw`{\rtf1 {}`)), CannotShow);
  const doc = await readRtf(rtf('{\\rtf1 ' + '{'.repeat(10_000) + 'too deep' + '}'.repeat(10_000) + 'tail}'));
  assert.equal(words(doc.blocks), 'tail');
  assert.ok(doc.remarks.length);
});

test('An overlong letter gives the beginning with a cut notice', async () => {
  const doc = await readRtf(rtf('{\\rtf1 ' + 'x\\par '.repeat(WORD_LIMITS.blocks + 10) + '}'));
  assert.ok(doc.cut);
  assert.equal(doc.blocks.length, WORD_LIMITS.blocks);
});
