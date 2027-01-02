// The words of a web page over 2 MB (the owner, 25.12.2026: no more "too large to show here"): all of it where one frame can
// draw it, else its start, cut where no tag and no letter breaks, and never more read than that. What nobody sees does not
// use that start up, and nothing passes as unseen that a frame would draw.
// Owns: these assertions only. Never: draws a page (the window test does).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FileBytes, PIECE } from '../../../src/ui/workspace/long-text/bytes.ts';
import { PAGE_LIMIT, PAGE_LIMIT_PHONE, pageText } from '../../../src/ui/workspace/long-text/page-text.ts';

const always = () => true;
const nothing = () => undefined;

/** A file of these bytes, and which pieces of it were asked for. */
function held(bytes: Uint8Array) {
  const asked: number[] = [];
  const file = new FileBytes(async (offset) => { asked.push(offset / PIECE); return { bytes: bytes.slice(offset, offset + PIECE), size: bytes.length }; });
  return { file, asked };
}
const page = (body: string) => `<!doctype html><title>Bericht</title><body>${body}</body>`;

test('a report with its pictures inside is there whole', async () => {
  const html = page(`<h1>Grüße – 5 €</h1>${`<img src="data:image/png;base64,${'iVBORw0K'.repeat(100_000)}">`.repeat(7)}<p>Ende</p>`);
  const bytes = new TextEncoder().encode(html);
  assert.ok(bytes.length > 5 * PIECE);
  const shares: number[] = [];
  const read = await pageText(held(bytes).file, PAGE_LIMIT, (share) => shares.push(share), always);
  assert.ok(read && read.text === html, 'every letter of it, also those cut by a piece');
  assert.deepEqual([read.shown, read.size], [bytes.length, bytes.length]);
  assert.equal(shares.at(-1), 1);
  assert.deepEqual([...shares].sort((a, b) => a - b), shares, 'the share only grows');
});

/** What a page weighs: its elements, and a share for the bytes of its words. */
const weighed = (html: string) => html.match(/<[^/]/g)!.length + new TextEncoder().encode(html.replace(/<[^>]*>/g, '')).length / 128;

test('a table of a million rows: its start, up to what a frame can draw, and no more is read', async () => {
  const row = '<tr><td>1</td><td>Grüße</td></tr>\n';
  const bytes = new TextEncoder().encode(page(`<table>${row.repeat(1_000_000)}</table>`));
  const drawn = [];
  for (const limit of [PAGE_LIMIT, PAGE_LIMIT_PHONE]) {
    const { file, asked } = held(bytes);
    const read = await pageText(file, limit, nothing, always);
    assert.ok(read && read.shown < read.size && read.size === bytes.length);
    assert.ok(Math.abs(weighed(read.text) - limit.weight) <= 2, `weighs ${weighed(read.text)} of ${limit.weight}`);
    assert.match(read.text.slice(-6), /(>|\d|ße|\n)$/, 'cut between two tags');
    assert.ok(Math.max(...asked) * PIECE <= read.shown + 2 * PIECE, `asked for the pieces ${asked.join(', ')}`);
    drawn.push(read.shown);
  }
  assert.ok(drawn[1]! < drawn[0]! / 3, 'a phone draws far less of it');
});

/** The text's bytes as a file holds them. */
const written = (text: string, as: 'utf8' | 'le' | 'be'): Uint8Array => new Uint8Array(as === 'utf8' ? Buffer.from(text)
  : Buffer.concat([Buffer.from(as === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]), as === 'le' ? Buffer.from(text, 'utf16le') : Buffer.from(text, 'utf16le').swap16()]));

test('nothing a frame would draw passes as unseen', async () => {
  const cells = '<td>1</td>'.repeat(300_000);
  for (const start of ['', '<title><script></title>', '<textarea><script></textarea>', '<!-->', '<!--->', '<!-- a --><style></style>', '<script/>', '<svg><style/></svg>', '<p ">', '<p a="', "<p a='>", '<script><!-- <script></script>', '<styles>', '</ a="', '<xmp><style></xmp>', '<noscript><!--</noscript>']) {
    const html = page(`${start}<table>${cells}`);
    const read = await pageText(held(written(html, 'utf8')).file, PAGE_LIMIT_PHONE, nothing, always);
    const drawn = read!.text.match(/<[a-z]/gi)!.length;
    assert.ok(read!.shown < read!.size && drawn <= PAGE_LIMIT_PHONE.weight, `${start}: ${drawn} elements`);
  }
});
