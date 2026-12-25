// One plugin's folder: the shared cases in test/folders, which the app's own reader runs through as well, the file list
// with the worked example of the contract, and what the store refuses where the app is patient.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileList, sha256 } from '../file-list.mjs';
import { readFolder } from '../folder.mjs';

const FOLDERS = fileURLToPath(new URL('./folders/', import.meta.url));
const filesOf = (dir) => new Map(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name)).map((file) => [path.relative(dir, file).replaceAll('\\', '/'), readFileSync(file)]));
const folder = (files) => new Map(Object.entries(files).map(([name, content]) => [name, Buffer.from(content)]));

for (const name of readdirSync(FOLDERS).filter((entry) => !entry.startsWith('.'))) {
  const expected = JSON.parse(readFileSync(path.join(FOLDERS, name, 'expected.json'), 'utf8'));
  test(`folder ${name}: ${expected.shows}`, () => {
    const files = filesOf(path.join(FOLDERS, name, 'plugin'));
    const { read, refused } = readFolder(files, expected.name);
    assert.deepEqual(read, expected.read);
    if (expected.refused) assert.ok(refused.some((sentence) => sentence.includes(expected.refused)), refused.join('\n'));
    else assert.deepEqual(refused, []);
    const { hash, files: number, bytes } = fileList(files);
    assert.deepEqual({ files: number, bytes, hash }, { files: expected.files, bytes: expected.bytes, hash: expected.hash });
  });
}

test('the worked example of the contract, letter for letter; the two likely mistakes give another hash', () => {
  const { text, hash } = fileList(folder({ 'plugin.json': '{"title":"Hi"}\n', 'index.html': '<h1>Hi</h1>\n' }));
  assert.equal(text, '288b6b0fbcbf9aecff993cf61fc0d5aae8150eb7470c729d0b479bf98d99190f 12 index.html\n40eb494eb398109bde3b27bc82d29a119f210f4fd5c6d56d3fb9eec85859f495 15 plugin.json\n');
  assert.equal(hash, '3b65b90a7aea4b33ea98b9c2f1ff44feccc2f9421e14af7efe028736b925f013');
  assert.match(sha256(text.trimEnd()), /^2aaefcf3/);
  assert.match(sha256(text.replaceAll('\n', '\r\n')), /^3225e6eb/);
});

test('what the app would only report, the store refuses, each with a sentence that names the file', () => {
  const page = { 'index.html': '<h1>Hi</h1>' };
  const refusal = (files) => readFolder(folder(files), 'x').refused.join('\n');
  assert.equal(refusal(page), '');
  assert.match(refusal({ ...page, 'plugin.json': '[1]' }), /`plugin.json` has to start with \{/);
  assert.match(refusal({ ...page, 'plugin.json': Buffer.from([0x7b, 0xff, 0x7d]) }), /encoding UTF-8/);
  assert.match(refusal({ ...page, 'plugin.json': `{"about":"${'x'.repeat(66_000)}"}` }), /larger than 64 KB/);
  assert.match(refusal({ 'index.html': ' \n' }), /`index.html` is empty/);
  assert.match(refusal({ 'index.html': Buffer.alloc(8 * 1024 * 1024 + 1, 97) }), /larger than 8 MB/);
  for (const dashboard of ['https://example.com/x.html', '../x.html', 'data.json', '//host/x.html']) {
    assert.match(refusal({ ...page, 'plugin.json': JSON.stringify({ dashboard }) }), /has to name an HTML file in the plugin's folder/, dashboard);
  }
  // a program does not excuse a page that is there and broken
  assert.match(refusal({ 'plugin.ts': 'x', 'index.html': '' }), /is empty/);
});

test('an entry of the wrong kind is no refusal, but its author hears of it', () => {
  const { hints, refused } = readFolder(folder({ 'index.html': '<p>x', 'plugin.json': '{"internet":"true","title":4}' }), 'x');
  assert.deepEqual(refused, []);
  assert.equal(hints.length, 2);
  assert.match(hints[0], /"internet" has to be true or false, without quotes/);
});

test('a title is refused by its own length, and the sentence says where it stands', () => {
  const refusal = (files) => readFolder(folder(files), 'x').refused.join('\n');
  const page = (title) => ({ 'index.html': `<title>${title}</title><h1>Hi</h1>` });
  const json = (title) => ({ 'index.html': '<h1>Hi</h1>', 'plugin.json': JSON.stringify({ title }) });
  for (const files of [page, json]) assert.equal(refusal(files('x'.repeat(60))), '');
  assert.equal(refusal(json('x'.repeat(61))), 'The title is 61 characters long, and 60 is the most. Shorten "title" in `plugin.json`.');
  assert.equal(refusal(page('x'.repeat(200))), 'The title is 200 characters long, and 60 is the most. Shorten the `<title>` of `index.html`.');
  assert.equal(refusal({ ...page('x'.repeat(200)), 'plugin.json': '{"title":"Short"}' }), '', 'the page counts only where plugin.json says nothing');
});
