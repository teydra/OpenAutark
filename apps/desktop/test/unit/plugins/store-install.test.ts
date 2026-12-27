// Installing from the plugin store: two steps, exactly the files that were shown, byte for byte, and nothing in the plugins
// folder after anything that went wrong on the way. Real folders, a small server on this PC in place of GitHub.
// Owns: these assertions only. Never: reaches the internet.

import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { until, version } from './code-helpers.ts';
import { agentOf, CLICK, inPlugins, install, LIST, look, market, OUT, read, type Files, type Shop } from './store-helpers.ts';
import { refused } from './plugin-rig.ts';

const HI: Files = { 'index.html': '<h1>Hi</h1>\n', 'plugin.json': '{"title":"Hi"}\n' };
/** The bytes a text would not keep: a picture's head, a zero, a BOM, CRLF, half a character. */
const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0xef, 0xbb, 0xbf, 0xc3, 0x28, 0x0d, 0x0a]);
const WASM = Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), Buffer.from(Array.from({ length: 256 }, (_, byte) => byte))]);
/** A plugins folder without anything of the store: no plugin, no folder it was working in. */
const empty = (names: string[]): void => assert.deepEqual(names, []);
const sideOf = (names: string[]): string => names.find((name) => /^\.store-/.test(name)) ?? assert.fail('there is no side folder');

test('two steps install exactly the files of the list, a picture and a WASM file byte for byte', async (t) => {
  const { s, w } = await market(t);
  const files: Files = { ...HI, 'art/leaf.png': PICTURE, 'lib/count.wasm': WASM };
  const entry = s.put('maria-k.my-day', files, { title: 'My Day', about: 'What today brings.', installs: 12, stars: 4.5, votes: 3 });

  const found = await w.store.find('day');
  assert.equal(found.total, 1);
  assert.deepEqual([found.plugins[0].id, found.plugins[0].title, found.plugins[0].installs, found.plugins[0].installed], ['maria-k.my-day', 'My Day', 12, undefined]);
  empty(inPlugins(w));

  const first = await look(w, 'maria-k.my-day');
  assert.equal(first.shown, entry.hash);
  assert.deepEqual([first.owner, first.dashboard, first.program, first.internet, first.ask, first.files, first.bytes, first.since, first.update], ['maria-k', true, false, false, false, 4, entry.bytes, '2026-12-21', undefined]);
  assert.equal(first.url, `https://github.com/maria-k/plugins/tree/${entry.commit}/my-day`);
  assert.deepEqual(await w.plugins.list(), [], 'nothing is installed by looking');

  const done = await w.store.install('maria-k.my-day', CLICK, { shown: first.shown });
  assert.deepEqual(done, { step: 'done', plugin: 'my-day' });
  assert.equal((await w.plugins.get('my-day')).store?.id, 'maria-k.my-day');
  assert.deepEqual(inPlugins(w), ['my-day']);
  for (const [file, bytes] of Object.entries(files)) assert.deepEqual(read(w, 'my-day', ...file.split('/')), Buffer.from(bytes as string), file);
  const [info] = await w.plugins.list();
  assert.deepEqual(info.store, { id: 'maria-k.my-day', owner: 'maria-k', url: first.url, since: '2026-12-21' });
  assert.equal((await w.store.find('maria-k.my-day')).plugins[0].installed, 'my-day');
  await assert.rejects(w.store.install('maria-k.my-day', CLICK), refused('conflict', /installed already/));
});

test('the worked example of the contract installs under its hash', async (t) => {
  const { s, w } = await market(t);
  const entry = s.put('ada.hi', HI, { title: 'Hi' });
  assert.equal(entry.hash, '3b65b90a7aea4b33ea98b9c2f1ff44feccc2f9421e14af7efe028736b925f013');
  assert.equal(await install(w, 'ada.hi'), 'hi');
});

test('a second plugin of the same name gets a folder of its own, and one that was there stays as it is', async (t) => {
  const { s, w } = await market(t, { files: { 'hi/index.html': 'mine' } });
  s.put('ada.hi', HI);
  s.put('bob.hi', { 'index.html': 'bob' });
  const [ada, bob] = [await install(w, 'ada.hi'), await install(w, 'bob.hi')];
  assert.equal(new Set(['hi', ada, bob]).size, 3);
  assert.equal(String(read(w, 'hi', 'index.html')), 'mine');
  assert.equal(String(read(w, bob, 'index.html')), 'bob');
  assert.equal((await w.plugins.get('hi')).store, undefined, 'the folder that was there comes from nowhere');
});

for (const [name, spoil, words] of [
  ['one changed byte in a file', (s: Shop) => s.served.set(s.fileAt(s.entries[0], 'index.html'), '<h1>Ho</h1>\n'), /^What arrived is not what the store lists/],
  ['a file that goes on after its size', (s: Shop) => s.served.set(s.fileAt(s.entries[0], 'index.html'), '<h1>Hi</h1>\n<script>'), /^What arrived is not what the store lists/],
  ['a file that ends early', (s: Shop) => s.served.set(s.fileAt(s.entries[0], 'index.html'), '<h1>Hi'), /^What arrived is not what the store lists/],
  ['a changed list of files', (s: Shop) => { const at = `/teydra/autark-plugins/index/files/${s.entries[0].hash}.txt`; s.served.set(at, String(s.served.get(at)).replace('index', 'other')); }, /^What arrived is not what the store lists/],
  ['a list of files longer than the store says', (s: Shop) => { s.entries[0].files = 1; s.list(); }, /^What arrived is not what the store lists/],
  ['sizes that do not add up', (s: Shop) => { s.entries[0].bytes += 1; s.list(); }, /^What arrived is not what the store lists/],
  ['a program the list keeps quiet about', (s: Shop) => { s.put('ada.hi', { ...HI, 'plugin.js': 'export default () => {};' }, { program: false }); }, /./],
  ['an address that leads elsewhere', (s: Shop) => { const at = s.fileAt(s.entries[0], 'index.html'); s.served.set(`/moved${at}`, '<h1>Hi</h1>\n'); s.served.set(at, 302); }, /GitHub answered 302/],
] as const) {
  test(`${name}: refused at the first step, and nothing stays behind`, async (t) => {
    const { s, w } = await market(t);
    s.put('ada.hi', HI);
    spoil(s);
    await assert.rejects(w.store.install('ada.hi', CLICK), (error: { code?: string; message: string }) => { assert.match(error.message, words); assert.notEqual(error.code, undefined, String(error)); return true; });
    empty(inPlugins(w));
    assert.deepEqual(await w.plugins.list(), []);
    assert.ok(!s.asked.some((url) => url.startsWith('/moved')), 'no redirect is followed');
  });
}

for (const [name, touch] of [
  ['a changed byte', (side: string) => writeFileSync(path.join(side, 'index.html'), '<h1>Ha</h1>\n')],
  ['one more file', (side: string) => writeFileSync(path.join(side, 'plugin.js'), 'export default () => {};')],
  ['a file in a folder of its own', (side: string) => { mkdirSync(path.join(side, 'more')); writeFileSync(path.join(side, 'more', 'x.js'), ''); }],
  ['a missing file', (side: string) => rmSync(path.join(side, 'plugin.json'))],
  ['a link in place of a folder', (side: string) => symlinkSync(path.dirname(side), path.join(side, 'out'), 'junction')],
] as const) {
  test(`${name} in the side folder between the two steps never gets into the plugins folder`, async (t) => {
    const { s, w } = await market(t);
    const entry = s.put('ada.hi', HI);
    const { shown } = await look(w, 'ada.hi');
    touch(path.join(w.dir('.'), sideOf(inPlugins(w))));
    // Fetching the right files anew is as good as refusing; what was touched may not arrive.
    await w.store.install('ada.hi', CLICK, { shown }).catch(refused('conflict', /changed on this PC/));
    const here = inPlugins(w).filter((one) => !one.startsWith('.'));
    if (here.length) {
      assert.deepEqual(readdirSync(w.dir('hi')).sort(), ['index.html', 'plugin.json']);
      assert.equal(String(read(w, 'hi', 'index.html')), '<h1>Hi</h1>\n');
    }
    assert.equal(entry.files, 2);
  });
}

test('a byte that changes in the last moment before the move is refused', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  const { shown } = await look(w, 'ada.hi');
  // Whenever the store looks at its clock somebody writes into the side folder, the last time just before the move.
  Object.defineProperty(w.state, 'ahead', { get: () => {
    for (const name of inPlugins(w)) if (name.startsWith('.store-') && existsSync(path.join(w.dir(name), 'index.html'))) writeFileSync(path.join(w.dir(name), 'index.html'), '<h1>Ha</h1>\n');
    return 0;
  } });
  await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('conflict', /changed on this PC/));
  empty(inPlugins(w).filter((name) => !name.startsWith('.')));
});

test('a file far longer than the list says is broken off, not read to its end', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  const at = s.fileAt(s.entries[0], 'index.html');
  s.served.set(at, Buffer.alloc(8 * 1024 * 1024, 'x'));
  await assert.rejects(w.store.install('ada.hi', CLICK), refused('conflict', /not what the store lists/));
  await until('the server noticed', () => s.cut.includes(at));
  empty(inPlugins(w));
});

test('a version that moved on between the steps is shown again, for a person and for an agent', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  const first = await look(w, 'ada.hi');
  assert.equal((await w.store.install('ada.hi', agentOf('ag_1'))).step, 'look');
  const next = s.put('ada.hi', { ...HI, 'index.html': 'new' });
  w.state.ahead += 6 * 60_000; // the list at hand is old enough to be asked for again
  const person = await w.store.install('ada.hi', CLICK, { shown: first.shown });
  const agent = await w.store.install('ada.hi', agentOf('ag_1'));
  for (const answer of [person, agent]) assert.deepEqual([answer.step, answer.step === 'look' && answer.shown], ['look', next.hash]);
  assert.deepEqual(await w.plugins.list(), []);
  assert.equal((await w.store.install('ada.hi', agentOf('ag_1'))).step, 'done');
  assert.equal(String(read(w, 'hi', 'index.html')), 'new');
});

test('an agent installs by the same call twice, within half an hour, and only what it was shown itself', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  const step = async (id: string): Promise<string> => (await w.store.install('ada.hi', agentOf(id))).step;
  assert.equal(await step('ag_1'), 'look');
  assert.equal(await step('ag_2'), 'look', "another agent's repeat is a first step");
  w.state.ahead += 31 * 60_000;
  assert.equal(await step('ag_1'), 'look', 'half an hour later it is a first step again');
  assert.equal(await step('ag_1'), 'done');
});

test("what a person's window did not show, or not tick, installs nothing", async (t) => {
  const { s, w } = await market(t, { trust: false });
  s.put('ada.hi', { ...HI, 'plugin.ts': version('one') });
  const { shown, ask } = await look(w, 'ada.hi');
  assert.equal(ask, true);
  for (const said of [{}, { shown }, { shown: 'f'.repeat(64), agreed: true }, { agreed: true }]) {
    assert.equal((await w.store.install('ada.hi', CLICK, said)).step, 'look', JSON.stringify(said));
  }
  assert.deepEqual(await w.plugins.list(), []);
});

test('files that are gone: the list is asked once more, and what stays gone installs nothing', async (t) => {
  const { s, w } = await market(t);
  const old = s.put('ada.hi', HI);
  await w.store.find();
  const at = `/teydra/autark-plugins/index/files/${old.hash}.txt`;
  s.served.delete(at);
  const lists = (): number => s.asked.filter((url) => url === LIST).length;
  const before = lists();
  await assert.rejects(w.store.install('ada.hi', CLICK), refused('not_found', /cannot be reached right now/));
  assert.equal(lists(), before + 1);
  empty(inPlugins(w));

  const next = s.put('ada.hi', { ...HI, 'index.html': 'new' }); // the pin has moved: its list is the one that is served
  s.served.delete(at);
  assert.equal((await look(w, 'ada.hi')).shown, next.hash);

  s.put('bob.gone', { 'index.html': 'bob' });
  s.served.delete(s.fileAt(s.entries.find((entry) => entry.id === 'bob.gone')!, 'index.html'));
  w.state.ahead += 6 * 60_000;
  await assert.rejects(w.store.install('bob.gone', CLICK), refused('not_found', /cannot be reached right now/));
  assert.equal(inPlugins(w).filter((name) => name.startsWith('.store-')).length, 1, 'only the other one is still waiting there');
});

test('without the word on what was taken out there is no second step', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  const { shown } = await look(w, 'ada.hi');
  s.served.set(OUT, 500);
  await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('unavailable'));
  for (const body of ['', 'not a list', '{"v":1}']) {
    s.served.set(OUT, body);
    await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('unavailable', /taken out of the plugin store cannot be read/), body);
  }
  s.out([{ id: 'ada.hi', why: 'harmful', since: '2026-12-25' }]);
  await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('forbidden', /because it does harm/));
  assert.deepEqual(await w.plugins.list(), []);
});

test('a word on what was taken out that never could be read is none', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  s.served.set(OUT, 'not a list');
  const { shown } = await look(w, 'ada.hi');
  await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('unavailable', /taken out/));
  assert.deepEqual(await w.plugins.list(), []);
});

test('a limit of GitHub is said as one', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  s.served.set(s.fileAt(s.entries[0], 'index.html'), 429);
  await assert.rejects(w.store.install('ada.hi', CLICK), refused('rate_limited', /in an hour/));
  empty(inPlugins(w));
});

test('a hard link into the side folder cannot change what is installed afterwards', { skip: process.platform !== 'win32' && 'Windows only' }, async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', HI);
  const { shown } = await look(w, 'ada.hi');
  const side = path.join(w.dir('.'), sideOf(inPlugins(w)));
  const other = path.join(w.dir('.'), '..', 'held.html');
  linkSync(path.join(side, 'index.html'), other);
  await w.store.install('ada.hi', CLICK, { shown });
  writeFileSync(other, '<h1>Ha</h1>\n');
  assert.equal(String(read(w, 'hi', 'index.html')), '<h1>Hi</h1>\n');
});

test('a file GitHub fails to give for a moment is asked for again, and the question comes', async (t) => {
  const { s, w } = await market(t);
  const file = s.fileAt(s.put('ada.one', { 'index.html': 'hi', 'art/sun.txt': 'sun' }), 'art/sun.txt');
  s.served.set(file, 503);
  const answer = look(w, 'ada.one');
  await until('it was asked for', () => s.asked.includes(file));
  s.served.set(file, 'sun');
  assert.equal((await answer).files, 2);
  assert.equal(s.asked.filter((one) => one === file).length, 2);
});
