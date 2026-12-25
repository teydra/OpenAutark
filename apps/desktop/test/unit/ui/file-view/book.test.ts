// The books and archives shown in the lab, and the limits of their readers.
// Owns: these assertions. Never: needs a window, real document, installed font or network.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { nested, remaining } from '../../../../src/ui/workspace/file-view/archive/budget.ts';
import { parseArchive } from '../../../../src/ui/workspace/file-view/archive/packed.ts';
import { folderRows } from '../../../../src/ui/workspace/file-view/archive/rows.ts';
import { gunzip, parseTar } from '../../../../src/ui/workspace/file-view/archive/tar.ts';
import { parseBook } from '../../../../src/ui/workspace/file-view/book/book.ts';
import { chapterHtml } from '../../../../src/ui/workspace/file-view/book/chapter.ts';
import { CannotShow, viewOf, type ViewFile } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { zip } from '../../files/office-fixture.ts';
import { files, makeBook, record } from './book-files.ts';

const examples = files();
const sample = (name: string) => examples.find((item) => item.name === name)!;
const file = (name: string, mime = ''): ViewFile => ({ name, mime, blob: new Blob(['a']) });
const archive = (name: string) => parseArchive(sample(name).bytes, file(name));
const packed = (name: string, data: Buffer) => parseArchive(new Uint8Array(data), file(name));

test('EPUB: cover, contents and spine, including local styles, pictures and escaped names', async () => {
  const f = sample('Hills.epub');
  const book = await parseBook(f.bytes, f);
  assert.equal(book.title, 'Hills & Valleys');
  assert.deepEqual(book.chapters.map((c) => c.label), ['Cover', 'The climb', 'Sonnenuntergang']);
  assert.match(await chapterHtml(book, 0), /class="cover".*data:image\/png;base64,/);
  const html = await chapterHtml(book, 1);
  assert.match(html, /Brücke/);
  assert.match(html, /data:image\/png;base64,/);
  assert.match(html, /\.verse\{font-style: italic\}/);
  assert.doesNotMatch(html, /hiddenCode|<script|https:|<link|href=|url\(/);
  assert.match(await chapterHtml(book, 2), /Über den/);
});

test('EPUB: protected, damaged, large, or only an embedded font marked', async () => {
  await assert.rejects(parseBook(sample('Locked.epub').bytes, file('a')), /copy-protected/);
  await assert.rejects(parseBook(sample('Incomplete.epub').bytes, file('a')), /damaged/);
  const added = (name: string, data: string) => parseBook(new Uint8Array(zip([{ name, data }, ...makeBook()])), file('a'));
  const protectedPart = (path: string) => added('META-INF/encryption.xml', '<enc:CipherReference URI="' + path + '"/>');
  await assert.rejects(protectedPart('page.xhtml'), /copy-protected/);
  assert.equal((await protectedPart('Fonts/book.otf')).chapters.length, 3);
  const unstyled = await added('Book/reader.css', ' '.repeat(270_000));
  assert.match(await chapterHtml(unstyled, 1), /Brücke/, 'the words stay when the optional stylesheet is too large');
  const book = await added('Book/text/evening.xhtml', 'z'.repeat(2_100_000));
  await assert.rejects(chapterHtml(book, 2), /too large/);
});

test('A saved document preview, not its package listing, and a comic in reading order', async () => {
  const preview = await archive('Travel.pages');
  assert.ok(preview.kind === 'preview');
  assert.equal(await viewOf(preview.file), 'image');
  const pdf = await packed('Talk.key', zip([{ name: 'QuickLook/Preview.pdf', data: '%PDF-1.6' }]));
  assert.ok(pdf.kind === 'preview');
  assert.equal(await viewOf(pdf.file), 'pdf');
  await assert.rejects(archive('Costs.numbers'), /no saved preview/);
  const comic = await archive('Morning.cbz');
  assert.ok(comic.kind === 'comic');
  assert.deepEqual(comic.pages, ['1.png', '2.png', '3.png', '4.png', '5.png', '10.png']);
  await assert.rejects(packed('docs.rar', Buffer.alloc(0)), /another app/);
  await assert.rejects(packed('docs.7z', Buffer.alloc(0)), /another app/);
});

test('A tar.gz opens as folders; a single gzip opens its file, and counts the bytes as they come', async () => {
  const all = await archive('Trips.tar.gz');
  assert.ok(all.kind === 'listing');
  assert.deepEqual(folderRows(all.archive.items.values(), '').map((r) => r.name), ['Notes', 'View.txt']);
  assert.equal(new TextDecoder().decode(await all.archive.read('Notes/Trails.txt')), 'The northern path');
  const single = await archive('Notes.txt.gz');
  assert.ok(single.kind === 'single');
  assert.equal(single.file.name, 'Notes.txt');
  assert.match(await single.file.blob.text(), /mountains/);
  await assert.rejects(archive('Broken.tgz'), /damaged/);
  await assert.rejects(gunzip(new Uint8Array(gzipSync('x'.repeat(100_000))), 100), /too large/);
  await assert.rejects(packed('twice.gz', gzipSync(gzipSync('hi'))), /another app/);
});

test('tar: ustar prefix, pax byte length, GNU name, no links and no reads past the end', async () => {
  const path = 'A/'.repeat(60) + 'Grüße';
  const rest = ' path=' + path + '\n';
  const pax = (Buffer.byteLength(rest) + 3) + rest;
  const tar = new Uint8Array(Buffer.concat([
    record('notes', 'x', '0', 'Stuff'), record('pax', pax, 'x'), record('short', 'long'),
    record('name', 'Detailed/story.txt\0', 'L'), record('story', 'yes'),
    record('symlink', '', '2'), record('hardlink', '', '1'),
  ]));
  const read = parseTar(tar);
  assert.deepEqual([...read.items.keys()], ['Stuff/notes', path, 'Detailed/story.txt']);
  assert.equal(read.skipped, 2);
  assert.equal(await read.read('symlink'), undefined);
  assert.throws(() => parseTar(tar.slice(0, 513)), CannotShow);
  tar[1] = 0;
  assert.throws(() => parseTar(tar), CannotShow);
});

test('Automatic previews and taps share one budget, not one per wrapper', () => {
  let parent = file('archive.zip');
  const first = nested(parent, file('child'));
  const second = nested(first, file('next'));
  assert.equal(remaining(nested(parent, second)), remaining(parent) - 2);
  for (let i = 0; i < 8; i++) parent = nested(parent, file('inside'));
  assert.throws(() => nested(parent, file('last')), /Too many/);
});
