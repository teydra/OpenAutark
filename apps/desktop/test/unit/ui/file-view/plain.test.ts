// The files of plain-files.ts (24.12.2026), read the way the views read them: each gets its view, a zip gives back what went in,
// and a picture or a PDF out of it is whole.
// Owns: these assertions only. Never: a page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_VIEW_MAX } from '../../../../src/ui/workspace/media-facts.ts';
import { folderRows } from '../../../../src/ui/workspace/file-view/archive/rows.ts';
import { Zip } from '../../../../src/ui/workspace/file-view/unzip.ts';
import { CannotShow, textOf, viewOf } from '../../../../src/ui/workspace/file-view/view-file.ts';
import { files } from './plain-files.ts';

const made = new Map(files().map((file) => [file.name, file]));
const bytesOf = (name: string) => new Uint8Array(made.get(name)!.bytes) as Uint8Array<ArrayBuffer>;

test('each of these files gets its view, and data nothing here draws gets none', async () => {
  const views: Record<string, string | null> = {};
  for (const { name, mime, bytes } of made.values()) views[name] = await viewOf({ name, mime, blob: new Blob([new Uint8Array(bytes)]) });
  assert.deepEqual(views, {
    'delivery.zip': 'archive', '700 files.zip': 'archive', 'locked.zip': 'archive', 'damaged.zip': 'archive', 'note from an old PC.txt': 'text', 'server.log': 'text',
    'settings.json': 'text', 'empty.txt': 'text', 'offer.html': 'html', 'read me.md': 'markdown', 'photo.png': 'image', 'program.bin': null,
  });
});

test('a zip is walked folder by folder, and a file out of it is whole', async () => {
  const zip = new Zip(bytesOf('delivery.zip'));
  assert.deepEqual(folderRows(zip.items.values(), '').map((row) => `${row.name} ${row.folder ? row.files : 'file'}`).slice(0, 3), ['Leer 0', 'Übergabe 3', 'Alte Fassungen.zip file']);
  assert.deepEqual(folderRows(zip.items.values(), 'Leer/'), []);
  assert.deepEqual(await zip.read('Übergabe/Fotos/Küche.png'), bytesOf('photo.png'));
  assert.equal(await new Zip((await zip.read('Alte Fassungen.zip'))!).text('Notiz (alt).txt'), 'Der Schlüssel liegt unter der Matte.\n');
  assert.throws(() => new Zip(bytesOf('damaged.zip')), CannotShow);
});

test('an old text keeps its letters, and the log is longer than its first part', () => {
  assert.match(textOf(bytesOf('note from an old PC.txt'))!, /^Grüße aus München![^]*Straße[^]*Brücke/);
  assert.ok(bytesOf('server.log').length < TEXT_VIEW_MAX, 'the whole log is there after "Show more"');
  assert.equal(textOf(bytesOf('empty.txt')), '');
});
