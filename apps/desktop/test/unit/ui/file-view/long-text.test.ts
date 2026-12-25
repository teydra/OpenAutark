// Which files the Media tab reads piece by piece (25.12.2026, the owner: no more "file too large"): long text always, by its
// name, its type or its first bytes; other files in plain letters when they are too large to load; never a short file.
// Owns: these assertions only. Never: a page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_VIEW_MAX } from '../../../../src/ui/workspace/media-facts.ts';
import { isLongText, textAtStart } from '../../../../src/ui/workspace/file-view/long-text.ts';

const MB = 1024 * 1024;
const MOST = 25 * MB;
const of = (name: string, size: number, mime = 'application/octet-stream') => isLongText({ name, mime, size }, MOST);
const bytes = (text: string) => new TextEncoder().encode(text);

test('a text over the short view is read piece by piece, whatever its size', () => {
  assert.equal(of('server.log', TEXT_VIEW_MAX), false, 'just fits');
  assert.equal(of('server.log', TEXT_VIEW_MAX + 1), true);
  assert.equal(of('server.log', 3000 * MB), true);
  assert.equal(of('no ending', 3 * MB, 'text/plain'), true);
  assert.equal(of('settings.json', 3 * MB, 'application/json'), true);
});

test('a long file nothing names is looked at first, a short one is not', () => {
  assert.equal(of('journal', 3 * MB), 'look');
  assert.equal(of('journal', 3000 * MB), 'look');
  assert.equal(of('journal', 1 * MB), false);
});

test('files in plain letters keep their own view until they are too large to load', () => {
  for (const name of ['table.csv', 'table.tsv', 'read me.md', 'letter.eml', 'calendar.ics', 'contacts.vcf']) {
    assert.equal(of(name, MOST), false, `${name} opens in its view`);
    assert.equal(of(name, MOST + 1), true, `${name} is still readable`);
  }
});

test('a web page stays a page, whatever its size', () => {
  for (const size of [3 * MB, 3000 * MB]) assert.equal(of('offer.html', size), false);
});

test('a file that is no text is never read as one', () => {
  for (const name of ['book.xlsx', 'letter.docx', 'letter.rtf', 'talk.pptx', 'old.xls', 'delivery.zip', 'invoice.pdf', 'photo.png', 'film.mp4', 'song.mp3', 'font.ttf']) {
    assert.equal(of(name, 3000 * MB), false, name);
  }
});

test('the first bytes say whether a file nothing names is text', () => {
  assert.equal(textAtStart(bytes('Dec 25 09:00:01 server: started\n'.repeat(9))), true);
  assert.equal(textAtStart(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x42, 0])), true, 'UTF-16 with its mark');
  assert.equal(textAtStart(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])), false);
  assert.equal(textAtStart(bytes('%PDF-1.7\n')), false);
  assert.equal(textAtStart(bytes('BEGIN:VCALENDAR\r\n')), false, 'a calendar has a view of its own');
  const cut = bytes('Grüße aus Wien – 5 €').subarray(0, -1); // a piece ends inside a letter
  assert.equal(textAtStart(cut), true);
});
