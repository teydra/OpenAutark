// The frame of the Media tab's file views (24.12.2026): which view a file gets by its name, its type or its first bytes, how bytes
// become text, the zip reader in the page and an archive's list. Every file here is built by the test.
// Owns: these assertions only. Never: a page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folderRows } from '../../../../src/ui/workspace/file-view/archive/rows.ts';
import { Zip, ZIP_VIEW_LIMITS } from '../../../../src/ui/workspace/file-view/unzip.ts';
import { CannotShow, textOf, viewByBytes, viewFor, viewOf } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { zip } from '../../files/office-fixture.ts';

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part)));
const own = (buffer: Buffer) => new Uint8Array(buffer) as Uint8Array<ArrayBuffer>;

test('a file gets its view by its name, and by its type where the name says nothing', () => {
  const names: Record<string, string> = {
    'Invoice.pdf': 'pdf', 'letter.docx': 'word', 'letter.odt': 'word', 'letter.rtf': 'word', 'plan.xlsx': 'sheet', 'plan.csv': 'sheet',
    'talk.pptx': 'slides', 'old.doc': 'old-office', 'old.xls': 'old-office', 'note.msg': 'old-office', 'note.eml': 'mail', 'date.ics': 'cards',
    'anna.vcf': 'cards', 'all.zip': 'archive', 'book.epub': 'book', 'IMG_1.HEIC': 'picture', 'scan.tiff': 'picture', 'photo.jpg': 'image',
    'data.tar.gz': 'archive', 'note.gz': 'archive', 'work.tar': 'archive', 'test.tgz': 'archive', 'pages.cbz': 'archive', 'doc.pages': 'archive',
    'font.woff2': 'font', 'font.ttf': 'font', 'work.7z': 'archive', 'data.rar': 'archive', 'phone.apk': 'archive',
    'clip.mp4': 'video', 'song.mp3': 'audio', 'page.html': 'html', 'readme.md': 'markdown', 'list.txt': 'text',
  };
  for (const [name, view] of Object.entries(names)) assert.equal(viewFor('application/octet-stream', name), view, name);
  assert.equal(viewFor('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'attachment'), 'word');
  assert.equal(viewFor('application/epub+zip', 'download'), 'book');
  assert.equal(viewFor('application/zip', 'BOOK.EPUB'), 'book');
  assert.equal(viewFor('application/gzip', 'download'), 'archive');
  assert.equal(viewFor('application/octet-stream', 'thing.exe'), null);
  assert.equal(viewFor('constructor', 'download'), null);
  assert.equal(viewByBytes(bytes([31, 139, 8])), 'archive');
  assert.equal(viewByBytes(bytes('Rar!', [26, 7])), 'archive');
  assert.equal(viewFor('text/calendar; charset=utf-8', 'invite'), 'cards');
  assert.equal(viewFor('application/octet-stream', 'attachment'), null);
});

test('a file neither its name nor its type explains is looked at', async () => {
  assert.equal(viewByBytes(bytes('%PDF-1.7')), 'pdf');
  assert.equal(viewByBytes(bytes('PK', [3, 4], 'rest')), 'archive');
  assert.equal(viewByBytes(bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), 'old-office');
  assert.equal(viewByBytes(bytes([0, 0, 0, 24], 'ftypheic')), 'picture');
  assert.equal(viewByBytes(bytes([0, 0, 0, 24], 'ftypisom')), 'video');
  assert.equal(viewByBytes(bytes('key = value\n')), 'text');
  assert.equal(viewByBytes(bytes([0, 1, 2, 3, 0, 0, 7])), null);
  assert.equal(await viewOf({ name: 'settings.conf2', mime: 'application/octet-stream', blob: new Blob(['a = 1']) }), 'text');
  assert.equal(await viewOf({ name: 'download', mime: '', blob: new Blob(['%PDF-1.4\n']) }), 'pdf');
});

test('text is read in the letters it was written with, and data is no text', () => {
  assert.equal(textOf(new TextEncoder().encode('Grüße')), 'Grüße');
  assert.equal(textOf(bytes('Gr', [0xfc, 0xdf], 'e aus M', [0xfc], 'nchen')), 'Grüße aus München');
  assert.equal(textOf(bytes([0xff, 0xfe, 0x48, 0, 0x69, 0])), 'Hi');
  assert.equal(textOf(new TextEncoder().encode('ab€').subarray(0, 4), true), 'ab', 'a letter cut at the end of the first part');
  assert.equal(textOf(bytes([1, 0, 0, 0])), null);
});

test('a zip gives its files packed and unpacked, and names old Windows zips wrote', async () => {
  const archive = new Zip(own(zip([{ name: 'a/one.txt', data: 'one'.repeat(500) }, { name: 'two.txt', data: 'two', store: true }, { name: 'a/', data: '', store: true }])));
  assert.deepEqual([...archive.items.keys()], ['a/one.txt', 'two.txt', 'a/']);
  assert.equal(await archive.text('a/one.txt'), 'one'.repeat(500));
  assert.equal(await archive.text('two.txt'), 'two');
  assert.equal(await archive.read('a/'), undefined);
  assert.equal(await archive.read('none.txt'), undefined);

  const old = zip([{ name: 'Gr__e.txt', data: 'x', flags: 0 }]);
  for (let at = old.indexOf('Gr__e'); at >= 0; at = old.indexOf('Gr__e', at)) { old[at + 2] = 0x81; old[at + 3] = 0xe1; } // ü and ß in DOS letters
  assert.deepEqual([...new Zip(own(old)).items.keys()], ['Grüße.txt']);
});

test('a zip that is damaged, locked or larger than it says is refused with a sentence', async () => {
  assert.throws(() => new Zip(bytes('no zip at all')), CannotShow);
  assert.throws(() => new Zip(new Uint8Array(0)), CannotShow);
  const locked = new Zip(own(zip([{ name: 'secret.txt', data: 'x', flags: 0x801 }])));
  await assert.rejects(locked.read('secret.txt'), /protected with a password/);
  const claims = new Zip(own(zip([{ name: 'big.txt', data: 'x', claimSize: 0x7fffffff }])));
  await assert.rejects(claims.read('big.txt'), /too large/);
  const whole = zip([{ name: 'a.txt', data: 'hello '.repeat(100) }]);
  const list = whole.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const data = Buffer.from(whole).fill(0xff, 30 + 'a.txt'.length, list); // the packed bytes alone: the list still reads, the file does not
  await assert.rejects(new Zip(own(data)).read('a.txt'), CannotShow);
  assert.throws(() => new Zip(own(Buffer.from(whole).fill(0xff, list, list + 4))), CannotShow, 'a damaged list');
  assert.throws(() => new Zip(own(whole.subarray(0, whole.length - 30))), CannotShow, 'a file that ends too early');
});

test('one file cannot unpack into more than its limit, whatever the zip claims', async () => {
  const bomb = new Zip(own(zip([{ name: 'bomb', data: Buffer.alloc(65 * 1024 * 1024), claimSize: 10 }])));
  await assert.rejects(bomb.read('bomb'), /too large/);
});

test('stored entries must fit, and two reads cannot both take the last bytes', async () => {
  const wrong = new Zip(own(zip([{ name: 'raw', data: 'hello', store: true, claimSize: 1 }])));
  await assert.rejects(wrong.read('raw'), CannotShow);
  const limit = ZIP_VIEW_LIMITS.totalBytes;
  try {
    ZIP_VIEW_LIMITS.totalBytes = 5;
    const archive = new Zip(own(zip([{ name: 'a', data: 'hello' }])));
    const [one, two] = await Promise.allSettled([archive.text('a'), archive.text('a')]);
    assert.deepEqual(one, { status: 'fulfilled', value: 'hello' });
    assert.equal(two.status, 'rejected');
  } finally { ZIP_VIEW_LIMITS.totalBytes = limit; }
});

test('an archive is listed folder by folder: folders first, names in their natural order, no side files of a Mac', () => {
  const { items } = new Zip(own(zip(['b/2.txt', 'b/10.txt', 'b/deep/x.txt', 'z.txt', 'a.txt', '__MACOSX/a.txt', '.DS_Store'].map((name) => ({ name, data: 'x' })))));
  assert.deepEqual(folderRows(items.values(), '').map((row) => [row.name, row.folder, row.files]), [['b', true, 3], ['a.txt', false, 0], ['z.txt', false, 0]]);
  assert.deepEqual(folderRows(items.values(), 'b/').map((row) => row.path), ['b/deep/', 'b/2.txt', 'b/10.txt']);
});
