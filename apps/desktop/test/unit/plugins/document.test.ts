// A plugin's page as one document (plugins/document.ts): a page written by hand, a bundler's output, the texts such builders
// break on, that no address leads out of the plugin's folder, and that no page keeps the runtime busy.
// Owns: these assertions only. Never: a file outside its own temporary folder.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sandboxDocument } from '../../../src/runtime/http/sandbox.ts';
import { buildDocument } from '../../../src/runtime/plugins/document.ts';
import { PluginFiles } from '../../../src/runtime/plugins/files.ts';
import { MAX_NOTES } from '../../../src/runtime/plugins/parts.ts';
import { withLimit } from '../../../src/runtime/plugins/time-limit.ts';
import { tempDir } from '../store/helpers.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG_URL = `data:image/png;base64,${PNG.toString('base64')}`;

function folder(t: TestContext, files: Record<string, string | Buffer>): string {
  const temp = tempDir('wf-plugin-');
  t.after(() => temp.cleanup());
  const dir = path.join(temp.dir, 'plugin');
  mkdirSync(dir);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

function build(dir: string, page = 'index.html', internet = false, allowance?: number) {
  const built = buildDocument(new PluginFiles(dir, allowance), page, { internet });
  assert.ok(built, 'the page is built');
  return built;
}

test('a page written by hand: sheet, script, picture and icon stand in the document', (t) => {
  const dir = folder(t, {
    'index.html': '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>My &amp; day</title>\n<link rel="icon" href="fav.png"><link rel="stylesheet" href="style.css">\n<script src="./js/app.js" defer></script></head>\n<body><img src="img/cat.png" alt="a > b"><p>Hi</p></body></html>',
    'style.css': '@import "base.css";\nbody { background: url(img/cat.png) }',
    'base.css': 'h1 { color: red }',
    'js/app.js': 'document.querySelector("p").textContent = "ready"; // end',
    'img/cat.png': PNG,
  });
  const { html, title, notes } = build(dir);
  assert.deepEqual(notes, []);
  assert.equal(title, 'My & day');
  assert.match(html, /<style>[^<]*h1 \{ color: red \}[^<]*<\/style>/);
  assert.equal(html.split(PNG_URL).length - 1, 2, 'in the sheet and in the picture');
  assert.match(html, /alt="a > b"/);
  assert.doesNotMatch(html, /fav\.png|style\.css|src="\.\/js/);
  assert.match(html, /textContent = "ready"; \/\/ end\n\/\/# sourceURL=js\/app\.js\n<\/script><\/body>/, 'a deferred script waits for the page');
});

test('a bundler\'s output: addresses from the top, a module, fonts and pictures of the sheet and the script', (t) => {
  const dir = folder(t, {
    'dist/index.html': '<!doctype html><html><head><script type="module" crossorigin src="/assets/index-abc.js"></script><link rel="modulepreload" href="/assets/index-abc.js"><link rel="stylesheet" crossorigin href="/assets/index-xyz.css"></head><body><div id="root"></div></body></html>',
    'dist/assets/index-abc.js': 'const p="/assets/cat-1.png";const cost="$& $1 $$";document.getElementById("root").innerHTML="<img src="+p+">";\n//# sourceMappingURL=index-abc.js.map',
    'dist/assets/index-xyz.css': '@font-face{font-family:A;src:url(/assets/font.woff2) format("woff2")}.a{background:url("./cat-1.png")}',
    'dist/assets/font.woff2': Buffer.from('wOF2font'),
    'dist/assets/cat-1.png': PNG,
  });
  const { html, notes } = build(dir, 'dist/index.html');
  assert.deepEqual(notes, []);
  assert.match(html, /<script type="module">const p="data:image\/png/);
  assert.ok(html.includes('const cost="$& $1 $$";'), 'a $ in the code stays as it is');
  assert.match(html, /src:url\("data:font\/woff2;base64,[^"]+"\) format/);
  assert.ok(html.includes(`.a{background:url("${PNG_URL}")}`));
  assert.doesNotMatch(html, /["'(]\/assets\/|crossorigin|modulepreload/);
  assert.match(html, /sourceURL=dist\/assets\/index-abc\.js\n/);
});

test('a script\'s own text cannot end its tag, and a name of its own is kept', (t) => {
  const dir = folder(t, {
    'index.html': '<script src="a.js"></script><script src="b c ü.js"></script><script src="own.js"></script><p>after</p>',
    'a.js': 'x = "</script><b>"; y = "<!-- <script>"; z = `</SCRIPT >`;',
    'b c ü.js': 'let b = 1',
    'own.js': 'let o = 1\n//# sourceURL=mine.ts',
  });
  const { html, notes } = build(dir);
  assert.deepEqual(notes, []);
  assert.equal(html.match(/<\/script/gi)?.length, 3);
  assert.ok(!html.includes('<!--'));
  assert.ok(html.includes('sourceURL=b%20c%20%C3%BC.js\n'), 'no blank: a browser ends the name there');
  assert.ok(html.includes('mine.ts</script>') && !html.includes('sourceURL=own.js'));
  assert.ok(html.endsWith('<p>after</p>'));
});

test('srcset, blanks, umlauts in both spellings, encoded names and url() in a style attribute', (t) => {
  const dir = folder(t, {
    'index.html': '<img srcset="a.png 1x, my%20cat.png 2x"><img src="Übersicht größe.png"><img src="u\u0308.png"><div style="background:url(\'a.png\')"></div><img src="a.png?v=2#x">',
    'a.png': PNG, 'my cat.png': PNG, 'Übersicht größe.png': PNG, 'ü.png': PNG,
  });
  const { html, notes } = build(dir);
  assert.deepEqual(notes, []);
  assert.ok(html.includes(`srcset="${PNG_URL} 1x, ${PNG_URL} 2x"`));
  assert.equal(html.split(PNG_URL).length - 1, 6);
});

test('a sheet as a minifier writes it, with conditions, and one behind a comment without an end', (t) => {
  const dir = folder(t, {
    'index.html': '<style>@import"a.css";@import url(b.css) screen;@import url( "a.css" );p{background:url( "cat.png" )}/* @import "gone.css"; url(gone.png)</style>',
    'a.css': 'a{color:red}', 'b.css': 'b{color:blue}', 'cat.png': PNG,
  });
  const { html, notes } = build(dir);
  assert.deepEqual(notes, []);
  assert.equal(html.split('a{color:red}').length - 1, 2);
  assert.match(html, /@media screen\s*\{\s*b\{color:blue\}/);
  assert.ok(html.includes(`url("${PNG_URL}")`) && html.includes('url(gone.png)'));
});

test('nothing outside the folder is read: .., absolute, encoded, file: and a junction', (t) => {
  const refs = ['../secret.txt', '..%2fsecret.txt', '%2e%2e/secret.txt', '..\\secret.txt', 'sub/../../secret.txt', '/../secret.txt', 'link/secret.txt', 'link/ü.txt'];
  const dir = folder(t, { 'sub/x.txt': 'x' });
  const outside = path.join(dir, '..', 'other');
  mkdirSync(outside);
  for (const file of [path.join(dir, '..', 'secret.txt'), path.join(outside, 'secret.txt'), path.join(outside, 'ü.txt')]) writeFileSync(file, 'TOPSECRET');
  const absolute = path.join(outside, 'secret.txt');
  refs.push(absolute, `file:///${absolute.replaceAll('\\', '/')}`);
  const link = path.join(dir, 'link');
  symlinkSync(outside, link, 'junction');
  try {
    const tags = refs.map((ref) => `<img src="${ref}"><link rel="stylesheet" href="${ref}"><script src="${ref}"></script><style>@import "${ref.replaceAll('\\', '\\\\')}"; a{b:url("${ref.replaceAll('\\', '\\\\')}")}</style><script>x = "${ref}.png"</script>`);
    writeFileSync(path.join(dir, 'index.html'), tags.join('\n'));
    const { html, notes } = build(dir);
    assert.ok(!html.includes('TOPSECRET') && !html.includes(Buffer.from('TOPSECRET').toString('base64')));
    assert.ok(notes.some((note) => /outside the plugin's folder/.test(note)));
    assert.equal(buildDocument(new PluginFiles(dir), 'link/secret.txt', { internet: false }), undefined);
    assert.equal(buildDocument(new PluginFiles(dir), '../secret.txt', { internet: false }), undefined);
  } finally { unlinkSync(link); }
});

test('what cannot be built in is a note that says what to do', (t) => {
  const dir = folder(t, {
    'index.html': '<link rel="stylesheet" href="gone.css"><script src="https://cdn.example/x.js"></script><script src="https://cdn.example/y.js"></script><script type="module" src="main.js"></script><script type="module" src="/src/main.tsx"></script><a href="two.html">2</a>',
    'main.js': 'import { a } from "./a.js";\na();',
  });
  const { notes } = build(dir);
  assert.equal(notes.length, 5, notes.join('\n'));
  assert.match(notes[0], /index\.html uses "gone\.css", but there is no such file/);
  assert.match(notes[1], /cdn\.example.*"internet": true/);
  assert.match(notes[2], /main\.js imports "\.\/a\.js"/);
  assert.match(notes[3], /has to be built first/);
  assert.match(notes[4], /links to "two\.html"/);
  assert.equal(build(dir, 'index.html', true).notes.length, 4, 'with the web on, its addresses are fine');
});

test('a page heavier than the limit leaves the file out and still shows', (t) => {
  const dir = folder(t, { 'index.html': '<img src="big.png"><p>text</p>', 'big.png': Buffer.concat([PNG, Buffer.alloc(5000)]) });
  const { html, notes } = build(dir, 'index.html', false, 2000);
  assert.ok(html.includes('src="big.png"') && html.includes('<p>text</p>'));
  assert.match(notes[0], /left out/);
});

test('the helper is the first script, also in a page without html or head and behind a comment', (t) => {
  for (const [index, page] of ['<script src="a.js"></script>', '<!-- made by hand -->\n<!doctype html><html><head><script src="a.js"></script></head></html>', '<!doctype html><head><script src="a.js"></script></head><body></body>', '<html><script src="a.js"></script></html>'].entries()) {
    const dir = folder(t, { 'index.html': page, 'a.js': 'PAGE' });
    const html = sandboxDocument(build(dir).html, 'HELPER');
    assert.ok(html.indexOf('HELPER') !== -1 && html.indexOf('HELPER') < html.indexOf('PAGE'), String(index));
  }
});

test('the author\'s own policy tag is dropped, and broken HTML does not stop the page', (t) => {
  const dir = folder(t, { 'index.html': '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><p>a</p><img src=', 'half.html': '<div><script>let a = 1' });
  assert.equal(build(dir).html, '<p>a</p><img src=');
  assert.ok(build(dir, 'half.html').html.includes('let a = 1'));
});

test('no text keeps the runtime busy: a page four times as long takes about four times as long', (t) => {
  const css = (text: string) => ({ 'index.html': `<style>${text}</style>` });
  const code = (text: string) => ({ 'index.html': '<script type="module" src="a.js"></script>', 'a.js': text });
  const odd: Record<string, (n: number) => Record<string, string>> = {
    '@import without an end': (n) => css(`${'@import a '.repeat(n)}{`),
    'a quoted @import without an end': (n) => css(`${'@import "a" '.repeat(n)}{`),
    'one long word behind @import': (n) => css(`@import ${'a'.repeat(n * 10)} {`),
    'open addresses': (n) => css('url('.repeat(n * 3)),
    'an address of blanks': (n) => css(`url(${' '.repeat(n * 10)}x`),
    'comments without an end': (n) => css('/* a'.repeat(n * 3)),
    'a style attribute': (n) => ({ 'index.html': `<p style="${'url('.repeat(n * 3)}">x</p>` }),
    'blank lines': (n) => code(`${'\n'.repeat(n * 10)}x()`),
    'exports without a file': (n) => code('\nexport a'.repeat(n)),
    'tags that never end': (n) => ({ 'index.html': '<!'.repeat(n * 5) }),
    'heads that never end': (n) => ({ 'index.html': `<html>${'<head '.repeat(n * 2)}` }),
    'commas in srcset': (n) => ({ 'index.html': `<img srcset="a${','.repeat(n * 10)}b">` }),
    'a path as long as a book': (n) => ({ 'index.html': `<img src="${'a/'.repeat(n * 5)}">` }),
    'many files that are missing': (n) => ({ 'index.html': Array.from({ length: n / 5 }, (_, i) => `<img src="${i}.png">`).join('') }),
  };
  for (const [name, files] of Object.entries(odd)) {
    const took = [5_000, 20_000].map((n) => {
      const dir = folder(t, files(n));
      const from = performance.now();
      const { html, notes } = build(dir);
      sandboxDocument(html, 'HELPER');
      assert.ok(!notes.some((note) => note.includes('too long')), name);
      return performance.now() - from;
    });
    assert.ok(took[1] < took[0] * 8 + 700, `${name}: ${took.map(Math.round).join(' ms, then ')} ms`); // 16 times would be the square
  }
});

test('a page with faults without end keeps a set number of notes, and names of the language itself are plain names', (t) => {
  const many = build(folder(t, { 'index.html': Array.from({ length: MAX_NOTES * 20 }, (_, i) => `<a href="${i}.html">x</a>`).join('') }));
  assert.equal(many.notes.length, MAX_NOTES);
  const own = build(folder(t, { 'index.html': '<title>a &constructor; b</title><constructor a="1">x</constructor><toString src="b.png">y</toString>' }));
  assert.deepEqual(own.notes, []);
  assert.equal(own.title, 'a &constructor; b');
  assert.match(own.html, /<constructor a="1">x/);
});

test('what is read for one page has an end too, also when nothing of it fits into the page', (t) => {
  const dir = folder(t, Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${i}.txt`, 'x'.repeat(1000)])));
  const files = new PluginFiles(dir, 1000);
  const reads = Array.from({ length: 10 }, (_, i) => files.bytes(`${i}.txt`));
  assert.deepEqual(reads.map((read) => ('why' in read ? read.why : read.bytes.length)), [1000, 1000, 1000, ...Array(7).fill('too-big')]);
  assert.ok('bytes' in files.bytes('0.txt'), 'what was read stays there');
});

test('building has an end: a page that takes too long, and one that breaks, are a note and no error', (t) => {
  const from = performance.now();
  assert.equal(withLimit(50, () => { for (;;); }), 'late');
  assert.equal(withLimit(50, () => /^(a+)+$/.test(`${'a'.repeat(40)}!`)), 'late', 'also inside one search');
  assert.ok(performance.now() - from < 5000);
  assert.deepEqual(withLimit(5000, () => 7), { value: 7 });
  assert.throws(() => withLimit(5000, () => { throw new TypeError('mine'); }), TypeError);

  const dir = folder(t, { 'index.html': `<title>a</title>${'<p title="b">c</p>'.repeat(200_000)}` });
  const late = buildDocument(new PluginFiles(dir), 'index.html', { internet: false, limitMs: 1 });
  assert.equal(late?.html, '');
  assert.equal(late!.late, true);
  assert.match(late!.notes[0], /^index\.html takes too long to put together/);
  const files = new PluginFiles(dir);
  const take = files.take.bind(files);
  let first = true;
  files.take = (bytes) => { if (first) { first = false; return take(bytes); } throw new Error('the disk is gone'); };
  writeFileSync(path.join(dir, 'index.html'), '<img src="a.png">');
  writeFileSync(path.join(dir, 'a.png'), PNG);
  assert.deepEqual(buildDocument(files, 'index.html', { internet: false }), { html: '', notes: ['index.html cannot be put together: the disk is gone.'] });
  const deep = new PluginFiles(dir);
  let calls = 0;
  const takeDeep = deep.take.bind(deep);
  deep.take = (bytes) => { if (calls++ === 0) return takeDeep(bytes); const again = (): number => again() + 1; return again() > 0; };
  assert.deepEqual(buildDocument(deep, 'index.html', { internet: false })?.notes, ['index.html cannot be put together: its files lead into one another too deep, or grow too large.']);
});
