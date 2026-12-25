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

test('a log as one page: its words weigh too, and it is cut in them on a whole letter', async () => {
  const start = '<!doctype html><pre>';
  for (const letter of ['a', 'ü', '€', '😀', '5 < 6 ']) {
    const bytes = new TextEncoder().encode(start + letter.repeat(Math.ceil((30 * PIECE) / new TextEncoder().encode(letter).length)));
    const read = await pageText(held(bytes).file, PAGE_LIMIT, nothing, always);
    assert.ok(read && read.shown > 24 * PIECE && read.shown < 27 * PIECE, `${letter}: ${read && read.shown / PIECE} MB of 30`);
    assert.ok(!read.text.includes('\uFFFD') && letter.startsWith(read.text.slice(start.length + letter.length * Math.floor((read.text.length - start.length) / letter.length))), `${letter}: ends with ${JSON.stringify(read.text.slice(-4))}`);
  }
});

test('a page over the byte limit ends before the picture that would be cut', async () => {
  const start = page('<p>Anfang</p>');
  const bytes = new TextEncoder().encode(`${start}<img src="data:image/png;base64,${'A'.repeat(3 * PIECE)}">`);
  const read = await pageText(held(bytes).file, { bytes: 2 * PIECE, weight: Infinity }, nothing, always);
  assert.deepEqual(read, { text: start, shown: start.length, size: bytes.length, seen: true, script: false });
});

/** The text's bytes as a file holds them. */
const written = (text: string, as: 'utf8' | 'le' | 'be'): Uint8Array => new Uint8Array(as === 'utf8' ? Buffer.from(text)
  : Buffer.concat([Buffer.from(as === 'le' ? [0xff, 0xfe] : [0xfe, 0xff]), as === 'le' ? Buffer.from(text, 'utf16le') : Buffer.from(text, 'utf16le').swap16()]));

test('a script, a style, a comment and the data of a picture leave the page all its room', async () => {
  const data = 'a{b:url("c")} if (x > 1 && y < 2) { z = "=>"; } '.repeat(65_000); // 3 MB, and none of it a tag
  for (const start of [`<style>${data}</style>`, `<SCRIPT type="module">${data}</SCRIPT >`, `<!-- ${data} -->`, `<img alt="Home > Settings" title='a "b" > c' src = "data:${'A'.repeat(data.length)}">`, `<title>${data}</title>`]) {
    for (const as of ['utf8', 'le', 'be'] as const) {
      const what = `${start.slice(0, 12)} in ${as}`;
      const whole = page(`${start}<p>Anfang</p>`);
      const all = await pageText(held(written(whole, as)).file, { bytes: PAGE_LIMIT.bytes, weight: 100 }, nothing, always);
      assert.ok(all && all.text === whole && all.shown === all.size && all.seen, `${what}: all of it`);
      // the words after it weigh as they do without it
      const long = await pageText(held(written(page(`${start}<p>${'Wien '.repeat(200_000)}`), as)).file, { bytes: PAGE_LIMIT.bytes, weight: 1000 }, nothing, always);
      const words = long!.text.length - page(start).length + '</body>'.length;
      const room = (1000 * 128) / (as === 'utf8' ? 1 : 2);
      assert.ok(long!.seen && Math.abs(words - room) < room / 50, `${what}: ${words} letters after it, ${room} have room`);
    }
  }
});

test('a name or an ending on the border of two pieces is read as one', async () => {
  const limit = { bytes: PAGE_LIMIT.bytes, weight: 100 };
  for (const [opens, ends] of [['<style>', '</style>'], ['<noscript>', '</noscript>'], ['<!--', '-->']] as const) {
    for (let before = 0; before <= opens.length + 1; before++) { // so many bytes of it lie in the first piece
      const html = `<!--${'a'.repeat(PIECE - 7 - before)}-->${opens}${'a '.repeat(PIECE / 4)}${ends}<p>Anfang</p>`;
      const read = await pageText(held(new TextEncoder().encode(html)).file, limit, nothing, always);
      assert.ok(read?.shown === read?.size && read?.seen, `${opens}, ${before} bytes before the border`);
    }
    for (let before = 0; before <= ends.length + 1; before++) {
      const html = `${opens}${'a'.repeat(PIECE - opens.length - before)}${ends}<p>Anfang</p>`;
      const read = await pageText(held(new TextEncoder().encode(html)).file, limit, nothing, always);
      assert.ok(read?.shown === read?.size && read?.seen, `${ends}, ${before} bytes before the border`);
    }
  }
});

test('nothing a frame would draw passes as unseen', async () => {
  const cells = '<td>1</td>'.repeat(300_000);
  for (const start of ['', '<title><script></title>', '<textarea><script></textarea>', '<!-->', '<!--->', '<!-- a --><style></style>', '<script/>', '<svg><style/></svg>', '<p ">', '<p a="', "<p a='>", '<script><!-- <script></script>', '<styles>', '</ a="', '<xmp><style></xmp>', '<noscript><!--</noscript>']) {
    const html = page(`${start}<table>${cells}`);
    const read = await pageText(held(written(html, 'utf8')).file, PAGE_LIMIT_PHONE, nothing, always);
    const drawn = read!.text.match(/<[a-z]/gi)!.length;
    assert.ok(read!.shown < read!.size && drawn <= PAGE_LIMIT_PHONE.weight, `${start}: ${drawn} elements`);
  }
});

test('a page that starts with more data than is drawn says that nothing of it is to be seen', async () => {
  const limit = { bytes: 2 * PIECE, weight: Infinity };
  const data = 'A'.repeat(3 * PIECE);
  for (const [body, seen] of [
    [`<style>${data}</style><p>Anfang</p>`, false], [`<script>${data}</script><p>Anfang</p>`, false], [`<!--${data}--><p>Anfang</p>`, false],
    [`\n<div>\n<img src="data:image/png;base64,${data}"></div>`, false], [`<style>p{}</style>\n<script>x()</script><p>\n</p><!--${data}-->`, false],
    [`<noscript>Turn on <b>JavaScript</b></noscript><template><p>Later</p></template><iframe src="a.html">No frames</iframe><style>${data}</style>`, false],
    [`<p>A</p><style>${data}</style>`, true], [`<img src="a.png"><style>${data}</style>`, true], [`<svg><path d="M0 0h9"/></svg><!--${data}-->`, true],
  ] as const) {
    const read = await pageText(held(written(page(body), 'utf8')).file, limit, nothing, always);
    assert.ok(read && read.shown < read.size);
    assert.equal(read.seen, seen, body.slice(0, 40));
  }
});

test('a page that draws itself with a script says so, though all of it is there', async () => {
  const code = `draw("<p>Wien</p>");${' if (a < b && c > d) { move(a); }'.repeat(90_000)}`; // 3 MB
  for (const [body, seen, script] of [
    [`<div><script>${code}</script>\n<div id="chart" class="plotly-graph-div" style="height:100%"></div><script>x()</script></div>`, false, true], // a chart saved as a page
    [`<noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div><script type="module">${code}</script>`, false, true], // an app in one file
    [`<script>${code}</script><style>body{margin:0}</style><div id="root"></div>`, false, true], // a test report: its style stands behind its script
    [`<h1>Umsatz</h1><div id="chart"></div><script>${code}</script>`, true, true],
    [`<style>${code}</style><div style="background:red;height:9em"></div>`, false, false], // drawn without a word, and without a script
  ] as const) {
    for (const as of ['utf8', 'le', 'be'] as const) {
      const read = await pageText(held(written(page(body), as)).file, PAGE_LIMIT_PHONE, nothing, always);
      assert.deepEqual([read!.shown === read!.size, read!.seen, read!.script], [true, seen, script], `${body.slice(0, 40)} in ${as}`);
    }
  }
});

test('a page in UTF-16 is cut on a whole letter', async () => {
  const text = `<p>Grüße 😀</p>`.repeat(200_000);
  for (const [mark, encoding] of [[[0xff, 0xfe], 'le'], [[0xfe, 0xff], 'be']] as const) {
    const bytes = Buffer.concat([Buffer.from(mark), encoding === 'le' ? Buffer.from(text, 'utf16le') : Buffer.from(text, 'utf16le').swap16()]);
    for (const limit of [{ bytes: PIECE, weight: Infinity }, { bytes: PIECE + 1, weight: Infinity }, { bytes: PIECE + 12, weight: Infinity }, { bytes: PAGE_LIMIT.bytes, weight: 5000 }]) {
      const read = await pageText(held(new Uint8Array(bytes)).file, limit, nothing, always);
      assert.ok(read && read.shown < read.size && read.shown > PIECE / 8, encoding);
      assert.ok(text.startsWith(read.text) && !/<[^>]*$/.test(read.text) && !/[\uD800-\uDBFF]$/.test(read.text), `${encoding}: ends with ${JSON.stringify(read.text.slice(-12))}`);
    }
  }
});

test('bytes that are no text, and a view that is gone', async () => {
  const data = held(new Uint8Array(3 * PIECE));
  assert.equal(await pageText(data.file, PAGE_LIMIT, nothing, always), null);
  const { file, asked } = held(new TextEncoder().encode(page('<p>x</p>'.repeat(PIECE))));
  assert.equal(await pageText(file, PAGE_LIMIT, nothing, () => asked.length < 2), null);
  assert.ok(asked.length <= 3, `stops reading: ${asked.join(', ')}`);
});
