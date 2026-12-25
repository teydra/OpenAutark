// The rules one by one, each with the smallest thing that breaks it and its neighbour that does not; and the two places
// outside this folder they have to agree with: the public library's ids, and the app's list of invisible signs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addDays, cleanText, clipped, code, contentProblem, folderFiles, HOUSE, idOfFile, LIMITS, line, ownerProblems, parseListing, pathProblem, PLUGIN_ID, titleKey, titleProblem,
} from '../rules.mjs';

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('no id of the public library can be one of ours, so ratings kept by id alone never mix', () => {
  const pattern = /const ENTRY_ID = (\/.+\/);/.exec(text('../../library/index-store.mjs'))[1];
  assert.equal(pattern, '/^[a-z0-9][a-z0-9-]{0,99}$/', 'the library changed its ids: look whether a dot fits in now');
  const library = /^[a-z0-9][a-z0-9-]{0,99}$/;
  for (const id of ['maria-k.my-day', 'a.b', '-.-', 'pdf', 'csv-cleanup', 'a.b.c', '.a', 'a.', 'a..b', 'A.b', 'a.b\n', '']) assert.ok(!(PLUGIN_ID.test(id) && library.test(id)), id);
  assert.ok(PLUGIN_ID.test('maria-k.my-day') && library.test('csv-cleanup'));
});

test('the invisible signs are the app\'s own, sign by sign', () => {
  const app = new RegExp(/const INVISIBLE = \/(.+)\/gu;/.exec(text('../../../apps/desktop/src/shared/text/clean.ts'))[1], 'u');
  const different = [];
  for (let n = 0; n <= 0x10ffff; n++) {
    if (n >= 0xd800 && n <= 0xdfff) continue;
    const sign = String.fromCodePoint(n);
    if (app.test(sign) !== (cleanText(sign) === '')) different.push(n.toString(16));
  }
  assert.deepEqual(different, []);
  assert.equal(cleanText('a\u202eb\u200bc\ufeff\u{e0041}d\te'), 'abcd\te');
});

test('the name of a listing file is the id', () => {
  assert.deepEqual(idOfFile('plugins/maria-k.my-day.json'), { id: 'maria-k.my-day' });
  for (const bad of ['maria-k.my-day.json', 'plugins/maria-k.json', 'plugins/Maria.day.json', 'plugins/a.b.c.json', 'plugins/a/b.c.json', 'plugins/a.b.JSON', 'plugins/a.b', 'plugins/../a.b.json', 'plugins/a.b.json\n', `plugins/${'a'.repeat(40)}.b.json`, `plugins/a.${'b'.repeat(41)}.json`]) {
    assert.match(idOfFile(bad).problem, /not a name the store can use/, bad);
  }
  for (const device of ['con', 'nul', 'com1', 'lpt0']) assert.match(idOfFile(`plugins/a.${device}.json`).problem, /Windows keeps the name/);
});

test('a listing file holds two texts and nothing else', () => {
  const parse = (value) => parseListing(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)), 'plugins/a.b.json');
  assert.deepEqual(parse({ path: 'x/my day', repo: 'A/b.c_d' }), { repo: 'A/b.c_d', path: 'x/my day' });
  for (const bad of ['', '{', 'null', '[]', '"x"', { repo: 'a/b' }, { repo: 'a/b', path: 1 }, { repo: 'a/b', path: '', by: 'me' }, { repo: 'a/b', path: null }]) assert.equal(parse(bad).problems?.length, 1, JSON.stringify(bad));
  assert.deepEqual(parse('\ufeff{"repo":"a/b","path":""}'), { repo: 'a/b', path: '' }, 'an editor on Windows may put a BOM there');
  assert.match(parseListing(Buffer.from([0x22, 0xff, 0x22]), 'x').problems[0], /not valid JSON/);
  for (const repo of ['https://github.com/a/b', 'a/b.git', 'a/b.GIT', 'a', 'a/b/c', 'a/..', 'a/.', 'a_b/c', 'a/b c', 'a/b?x', '']) assert.match(parse({ repo, path: '' }).problems.join(), /"repo" has to be the short name/, repo);
  for (const path of ['/x', 'x/', 'x//y', '../x', 'x/..', '.', 'x\\y', 'a:b', 'node_modules', '.git']) assert.match(parse({ repo: 'a/b', path }).problems.join(), /"path" is the plugin's folder/, path);
});

test('paths: what every system can hold, and nothing that leads out of the folder', () => {
  const nine = 'a/a/a/a/a/a/a/a/a';
  for (const good of ['index.html', 'my page.html', '.hidden', 'a/b/c.wasm', nine.slice(2), 'console.txt', 'x'.repeat(100), 'x.nul']) assert.equal(pathProblem(good), '', good);
  const bad = {
    'use only': ['ä.html', 'a:b', 'a\\b', 'a\nb', 'a\0', '', 'a//b', '/a', 'a/', 'x'.repeat(101), 'a%2fb', 'a\u202eb', 'a*b'],
    'cannot begin or end': [' a', 'a ', 'a.', '.', '..', '../a', 'a/../b', 'a/./b', 'a /b'],
    'Windows keeps': ['nul', 'NUL.txt', 'a/con.html', 'com1', 'lpt9.x.y', 'aux .txt', 'prn/a'],
    'more than 7 folders deep': [nine],
    'longer than': [`${'x'.repeat(90)}/${'y'.repeat(90)}`],
    'cannot be part': ['node_modules/a.js', 'x/NODE_MODULES/a.js', '.git/config', '.GIT', 'x/.git'],
  };
  for (const [sentence, paths] of Object.entries(bad)) for (const path of paths) assert.match(pathProblem(path), new RegExp(sentence), JSON.stringify(path));
});

const blob = (path, over = {}) => ({ path, mode: '100644', type: 'blob', size: 1, sha: 's', ...over });
const wrong = (...entries) => folderFiles(entries).problems.join('\n');

test('a folder: links, submodules, sizes, names that are one name to Windows', () => {
  assert.deepEqual(folderFiles([blob('index.html'), { path: 'a', mode: '040000', type: 'tree' }, blob('a/run.sh', { mode: '100755' })]).problems, []);
  assert.match(wrong(blob('a', { mode: '120000' })), /is a link/);
  assert.match(wrong({ path: 'a', mode: '160000', type: 'commit', sha: 's' }), /submodule/);
  assert.match(wrong(), /folder is empty/);
  assert.match(wrong(blob('a.html'), blob('A.html')), /differ only in capital letters/);
  assert.match(wrong(blob('index.html'), blob('Pages/x.html'), blob('pages/y.html')), /^The folders `Pages` and `pages` differ only in capital letters/);
  assert.match(wrong(blob('index.html'), blob('a/Deep/x.js'), blob('a/deep/more/y.js')), /The folders `a\/Deep` and `a\/deep` differ/);
  assert.equal(wrong(blob('index.html'), blob('a/deep/x.js'), blob('a/deep/more/y.js'), blob('b/Deep/z.js')), '', 'the same name in another folder is another folder');
  assert.match(wrong(blob('A'), blob('a/b')), /is a file and, in other letters, a folder/);
  assert.match(wrong(blob('Index.html')), /Rename `Index\.html` to `index\.html`/);
  assert.match(wrong(blob('PLUGIN.JSON')), /to `plugin\.json`/);
  assert.equal(wrong(blob('a/Index.html')), '');
  const many = (count) => Array.from({ length: count }, (_, n) => blob(`f${n}`));
  assert.equal(wrong(...many(500)), '');
  assert.match(wrong(...many(501)), /holds 501 files, and a plugin can have 500/);
  assert.equal(wrong(blob('a', { size: LIMITS.bytes })), '');
  assert.match(wrong(blob('a', { size: LIMITS.bytes }), blob('b')), /26 MB large, and a plugin can have 25 MB/);
  assert.match(contentProblem('a.png', Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:1\n')), /Git LFS/);
  assert.equal(contentProblem('a.png', Buffer.from('version')), '');
});

test('titles: two that read the same are the same', () => {
  const free = (title, others = ['My day'], more = {}) => titleProblem(title, { owner: 1, others, ...more });
  for (const same of ['My day', 'MY  DAY!', 'my-day', 'Mу dау', 'Ｍｙ ｄａｙ', 'Mý dáy', 'm\u200by day', '𝐌𝐲 𝐝𝐚𝐲']) assert.match(free(same), /already called `My day`/, same);
  assert.equal(titleKey('Bi11'), titleKey('BILL'));
  assert.equal(titleKey('T0D0'), titleKey('todo'));
  for (const other of ['My days', 'Your day', 'Мой день', '私の一日']) assert.equal(free(other), '', other);
  assert.match(free('!!!'), /no letter or digit/);
  assert.equal(free('My day', ['My day'], { kept: 'my DAY' }), '', 'a plugin keeps the title it has');
});

test('titles: nobody but us sounds like Autark or Teydra', () => {
  const free = (title, owner = 1) => titleProblem(title, { owner, others: [] });
  for (const ours of ['Autark', 'Autark Mail', 'autark-pro', 'A u t a r k', 'Аutаrk', 'Aut4rk', 'TeydraLab', 'By Teydra', 'My Autarkplugin']) assert.match(free(ours), /sounds as if the plugin came from/, ours);
  for (const word of ['Autarkie-Rechner', 'Autarky', 'Autarke Insel']) assert.equal(free(word), '', word);
  assert.equal(free('Autark Mail', HOUSE), '');
});

const NOW = Date.parse('2027-01-01T05:00:00Z');
const repo = (over = {}, owner = {}) => ({ id: 1, name: 'maria-k/my-day', owner: { id: 7, login: 'Maria-K', type: 'User', createdAt: '2020-01-01T00:00:00Z', ...owner }, ...over });
const who = (over = {}) => ownerProblems({ id: 'maria-k.my-day', path: '', repo: repo(), others: [], now: NOW, ...over }).join('\n');

test('who may list what', () => {
  assert.equal(who(), '');
  assert.match(who({ repo: repo({}, { type: 'Organization', id: undefined }) }), /belongs to an organisation/);
  assert.match(who({ id: 'eve.my-day' }), /has to begin with the name of the account/);
  assert.match(who({ known: { owner: 8 } }), /belonged to another GitHub account before/);
  assert.equal(who({ id: 'maria-old.my-day', known: { owner: 7 } }), '', 'the same number under a new login');
  assert.equal(who({ repo: repo({}, { createdAt: '2026-12-02T05:00:00Z' }) }), '');
  assert.match(who({ repo: repo({}, { createdAt: '2026-12-02T05:00:01Z' }) }), /Come back on 2027-01-02/);
  assert.match(who({ repo: repo({}, { createdAt: undefined }) }), /Come back later/);
  const listed = (count, over = {}) => Array.from({ length: count }, (_, n) => ({ id: `maria-k.p${n}`, repo: `maria-k/p${n}`, path: '', ...over }));
  assert.equal(who({ others: listed(4) }), '');
  assert.match(who({ others: listed(5) }), /5 is the most/);
  assert.match(who({ others: listed(5).map((one, n) => ({ ...one, id: `old-name.p${n}`, owner: 7 })) }), /5 is the most/, 'counted by number, also under an old login');
  assert.equal(who({ others: listed(5, { owner: 8 }) }), '', 'an old login of somebody else');
  assert.match(who({ others: [{ id: 'maria-k.x', repo: 'MARIA-K/my-day', path: '' }] }), /in the store already, as `maria-k\.x`/);
  assert.match(who({ others: [{ id: 'maria-k.x', repo: 'maria-k/old-name', repoId: 1, path: '' }] }), /in the store already/);
  assert.equal(who({ others: [{ id: 'maria-k.x', repo: 'maria-k/my-day', repoId: 1, path: 'other' }] }), '');
});

test('a stranger\'s text in a sentence is letters, digits and plain signs in a code span', () => {
  assert.equal(code('a`b\n@c<!--\u202e\u200b'), '`a?b?@c<!--??`');
  assert.equal(code(''), '`?`');
  assert.ok(code('😀'.repeat(200)).length <= 122);
  assert.equal(code('x'.repeat(121)), `\`${'x'.repeat(117)}...\``);
  assert.deepEqual(clipped(Array.from({ length: 13 }, (_, n) => `s${n}`)).slice(9), ['s9', 'And 3 more like these.']);
  assert.deepEqual(clipped(['a', 'a']), ['a']);
  const once = clipped(Array.from({ length: 50 }, (_, n) => `s${n}`));
  assert.deepEqual(clipped(once), once, 'the state and the comment both clip');
  assert.equal(clipped(['new', ...once]).at(-1), 'And 41 more like these.');
});

test('one line, and days', () => {
  assert.equal(line(' a\n\tb\u0000 c ', 60), 'a b c');
  assert.equal(line('x'.repeat(61), 60), `${'x'.repeat(59)}…`);
  assert.equal(line('x'.repeat(60), 60), 'x'.repeat(60));
  assert.equal(line(`${'x'.repeat(58)}😀yy`, 60), `${'x'.repeat(58)}…`);
  assert.equal(addDays('2026-12-29', 7), '2027-01-05');
  assert.equal(addDays('2027-03-27', 2), '2027-03-29');
});

test('a word of two alphabets that look alike is no title, one beside an alphabet with its own shapes is', () => {
  const said = (title) => titleProblem(title, { owner: 1, others: [] });
  // Cyrillic, Greek, Armenian, Cherokee, Coptic, Lisu; one letter among Latin ones each
  for (const other of ['\u0430', '\u03bf', '\u0585', '\u13aa', '\u2c9f', '\ua4d0']) assert.match(said(`Big Gard${other}n`), /The word `.+` in the title mixes letters of two alphabets/, other);
  assert.notEqual(said('Gar\u200bd\u0435n'), '', 'also with a sign between that nobody sees');
  assert.notEqual(said('Gar\u3164d\u0435n'), '');
  for (const fine of ['TODO\u30ea\u30b9\u30c8', 'AI\u52a9\u624b', 'K\ud31d', 'Line\u0e44\u0e17\u0e22', '\u041c\u043e\u0439 day', 'Caf\u00e9 \u0394', 'My \u041c\u0438\u0440-Tool', '5\u00b5m', '\u041c\u043e\u0439 \u0434\u0435\u043d\u044c']) assert.equal(said(fine), '', fine);
});

test('letters of other alphabets drawn like ours are ours: Cherokee, Coptic and Lisu, big and small', () => {
  for (const name of ['\ua4ee\ua4f4\ua4d4\ua4ee\ua4e3\ua4d7', '\u13aa\u13cc\u13a2\u13aa\u13a1\u13e6', '\u2c80\ua4f4\u2ca6\u2c81\u13d2\u2c94', '\u0394UTARK', '\u039bUT\u039bRK']) {
    assert.equal(titleKey(name), 'autark', name);
    assert.match(titleProblem(name, { owner: 1, others: [] }), /sounds as if/, name);
  }
  assert.equal(titleKey('\ua4da\ua4f3\ua4d1\ua4f0'), titleKey('COPE'));
  // Cherokee and Coptic have small forms of the same shapes
  assert.equal(titleKey('\uabaf\u2c9f\u2ca3\uab7c'), titleKey('cope'));
  assert.match(titleProblem('\ua4da\ua4f3\ua4d1\ua4f0', { owner: 1, others: ['Cope'] }), /already called/);
});

test('one sign in a word is ordinary, a sign between words divides them, and two letters are a mixed word', () => {
  const said = (title) => titleProblem(title, { owner: 1, others: [] });
  for (const fine of ['k\u03a9 meter', '10k\u2126', '\u0394T', '\u03bcSD', '\u03c0Calc', '\u03bbCalc', '\u041c\u0438\u0440\u2122', '\u2116\u0434\u043e\u043c', 'k\u03a9 and \u0394T']) assert.equal(said(fine), '', fine);
  for (const mixed of ['Telegram\u0431\u043e\u0442', '\u0421\u043c\u0435\u0442\u0430v2', '\u03bc\u03bcSD', 'Not\u03b5s', '\uff27\u0430rden']) assert.match(said(mixed), /mixes letters of two alphabets/, mixed);
  assert.match(said('Big G\u0430rd\u0435n\u2122'), /The word `G\u0430rd\u0435n` in/, 'the word as its author wrote it');
});

test('two titles that look the same are the same, also with a kra for a k or a filler that draws nothing', () => {
  assert.equal(titleKey('\u0138itchen'), titleKey('Kitchen'));
  for (const filler of ['\u3164', '\u1160', '\u115f', '\uffa0']) {
    assert.equal(titleKey(`Kit${filler}chen`), titleKey('Kitchen'), filler.codePointAt(0).toString(16));
    assert.notEqual(titleProblem(filler, { owner: 1, others: [] }), '', 'and alone it is no title');
  }
});
