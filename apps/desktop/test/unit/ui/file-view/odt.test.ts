// OpenDocument text: the same package and model the Word view opens, and extremes that must stay small.
// Owns: checks on the visible text and the choices behind it. Never: needs a browser.

import assert from 'node:assert/strict';
import test from 'node:test';
import { CannotShow } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { paragraphsOf, WORD_LIMITS, wordsOf, type Block } from '../../../../src/ui/workspace/file-view/word/model.ts';
import { readOdt } from '../../../../src/ui/workspace/file-view/word/odt.ts';
import { parseWord } from '../../../../src/ui/workspace/file-view/word/parse.ts';
import { files, odt } from './odt-files.ts';

const examples = files();
const read = (index: number) => {
  const { bytes, name, mime } = examples[index];
  return parseWord(bytes, { name, mime, blob: new Blob([bytes]) });
};
const words = (blocks: Block[]) => [...paragraphsOf(blocks)].map(wordsOf).join('\n');

test('An automatic style extends a named style, also in a template; only accepted text appears', async () => {
  for (const index of [0, 1]) {
    const doc = await read(index);
    const heading = doc.blocks[0];
    assert.ok(heading.kind === 'paragraph' && heading.level === 1);
    const start = heading.inlines[0];
    assert.ok(start.kind === 'text' && start.look.bold);
    assert.equal(start.look.colour, '#12545a');
    assert.equal(start.look.size, 19);
    assert.equal(words(doc.header), 'OPEN STUDIO / 08');
    assert.equal(words(doc.footer), 'Workshop notes');
    assert.doesNotMatch(words(doc.blocks), /Cancelled/);
    assert.ok(!doc.cut);
  }
});

test('The appointment, note, picture, list, merged header, repeated cells and link are all present', async () => {
  const doc = await read(0);
  assert.match(words(doc.blocks), /Saturday  ·\t10:00\nRoom Grün/);
  assert.match(words(doc.blocks), /3\. Ink the leaves\.\n3\.a\) Start with the veins\.\n4\. Press into paper\./);
  assert.equal(words(doc.notes[0].blocks), 'Use the courtyard entrance.');
  const runs = [...paragraphsOf(doc.blocks)].flatMap((p) => p.inlines);
  assert.ok(runs.some((run) => run.kind === 'note' && run.note === 0));
  assert.ok(runs.some((run) => run.kind === 'text' && run.look.italic && run.text === 'Grün'));
  assert.ok(runs.some((run) => run.kind === 'picture' && run.picture.blob?.type === 'image/png' && run.picture.width === 132));
  assert.ok(runs.some((run) => run.kind === 'text' && run.link === 'https://example.org/studio'));
  const table = doc.blocks.find((block) => block.kind === 'table');
  assert.ok(table?.rows[0].header);
  assert.equal(table.rows[0].cells[0].across, 2);
  assert.equal(table.rows[0].cells[0].ground, '#e2f5ee');
  assert.equal(table.rows[2].cells.length, 2);
});

test('A protected and a broken letter have different messages', async () => {
  await assert.rejects(read(2), (e) => e instanceof CannotShow && e.message === 'It is protected with a password.');
  await assert.rejects(read(3), (e) => e instanceof CannotShow && e.message === 'The file is damaged.');
});

test('Limits charge repeated rows for the paragraphs inside them, and do not allocate a million columns', async () => {
  for (const [rows, cells] of [[1000000, 20], [1, 1000000]]) {
    const doc = await readOdt(odt(`<table:table><table:table-row table:number-rows-repeated="${rows}"><table:table-cell table:number-columns-repeated="${cells}"><text:p>One</text:p></table:table-cell></table:table-row></table:table>`));
    const table = doc.blocks[0];
    assert.ok(doc.cut && table.kind === 'table');
    assert.ok(table.rows[0].cells.length <= WORD_LIMITS.columns);
    assert.ok(table.rows.length * table.rows[0].cells.length <= WORD_LIMITS.blocks);
  }
});

test('Notes, list continuation and external pictures keep their places without fetching anything', async () => {
  const doc = await readOdt(odt(`<text:list text:style-name="Steps" xml:id="a"><text:list-item text:start-value="7"><text:p>Seven</text:p></text:list-item></text:list>
    <text:list text:style-name="Steps" text:continue-list="a"><text:list-item><text:p>Eight</text:p></text:list-item></text:list>
    <text:p><text:a xlink:href="javascript:bad">No link</text:a><draw:frame><draw:image xlink:href="https://invalid.example/p.png"/></draw:frame></text:p>`));
  assert.equal(words(doc.blocks), '7. Seven\n8. Eight\nNo link');
  const end = doc.blocks[2];
  assert.ok(end.kind === 'paragraph');
  assert.ok(end.inlines[0].kind === 'text' && !end.inlines[0].link);
  assert.ok(end.inlines[1].kind === 'picture' && !end.inlines[1].picture.blob);
});
