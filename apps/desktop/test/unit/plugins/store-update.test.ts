// An update from the plugin store: what the person reads before it, one's own files that stay, the old folder whole in the
// Recycle Bin, and a run that ends at any moment of the move, after which the old plugin or the new one is there, never a mix.
// Owns: these assertions only. Never: reaches the internet.

import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { notWritten } from '../../../src/runtime/plugins/store/side.ts';
import { Crash } from '../../../src/runtime/plugins/store/swap.ts';
import { until, version, type World } from './code-helpers.ts';
import { agentOf, CLICK, inPlugins, install, look, market, read, type Files, type Shop } from './store-helpers.ts';
import { refused } from './plugin-rig.ts';

const ONE: Files = { 'index.html': 'one', 'plugin.json': '{"title":"Hi"}', 'old/gone.txt': 'one only' };
const TWO: Files = { 'index.html': 'two', 'plugin.json': '{"title":"Hi"}', 'new/more.txt': 'two only' };

/** The list at hand is old enough to be asked for again. */
const later = (w: World): void => { w.state.ahead += 6 * 60_000; };
const bins = (w: World): string[] => readdirSync(path.dirname(w.dir('.'))).filter((name) => name.startsWith('bin-')).sort();
const inBin = (w: World, name: string, ...file: string[]): string => readFileSync(path.join(path.dirname(w.dir('.')), name, ...file), 'utf8');
/** Every file of a plugin with its text. */
function whole(w: World, id: string, at = ''): Record<string, string> {
  const all: Record<string, string> = {};
  for (const entry of readdirSync(path.join(w.dir(id), at), { withFileTypes: true })) {
    const name = at ? `${at}/${entry.name}` : entry.name;
    Object.assign(all, entry.isDirectory() ? whole(w, id, name) : { [name]: String(read(w, id, ...name.split('/'))) });
  }
  return all;
}
const next = async (s: Shop, w: World, files: Files = TWO): Promise<void> => { s.put('ada.hi', files, { since: '2026-12-24' }); later(w); await w.store.find(); };

test('an update keeps what the store did not bring, and the old folder goes to the Recycle Bin whole', async (t) => {
  const { s, w } = await market(t);
  const first = s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  w.write('hi/notes/mine.txt', 'my own');
  w.write('hi/index.html', 'changed here');
  w.kv.set('wf.state', 'hi', { count: 7 }, 1);
  await next(s, w);
  const [row] = await w.plugins.list();
  assert.deepEqual(row.store?.update, { since: '2026-12-24' });
  const seen = await look(w, 'ada.hi');
  assert.deepEqual(seen.update, { grew: [], changes: `https://github.com/ada/plugins/compare/${first.commit}...${s.entries[0].commit}`, changedHere: 1 });
  assert.deepEqual(whole(w, 'hi')['index.html'], 'changed here', 'looking changes nothing');

  const done = await w.store.install('ada.hi', CLICK, { shown: seen.shown });
  assert.equal(done.step, 'done');
  assert.deepEqual(whole(w, 'hi'), { ...TWO, 'notes/mine.txt': 'my own' });
  assert.deepEqual(inPlugins(w), ['hi']);
  assert.deepEqual(w.kv.get('wf.state', 'hi'), { count: 7 }, 'what its page kept is still there');
  assert.equal(bins(w).length, 1);
  assert.deepEqual([inBin(w, bins(w)[0], 'index.html'), inBin(w, bins(w)[0], 'old', 'gone.txt'), inBin(w, bins(w)[0], 'notes', 'mine.txt')], ['changed here', 'one only', 'my own']);
  const [info] = await w.plugins.list();
  assert.deepEqual([info.store?.id, info.store?.since, info.store?.update], ['ada.hi', '2026-12-24', undefined]);
});

test('an open window hears of a new version as soon as any request brought the newer list', async (t) => {
  const { s, w } = await market(t);
  const told: Array<string | undefined> = [];
  w.fixture.bus.on('plugins.updated', ({ plugins }) => { told.push(plugins.find((plugin) => plugin.id === 'hi')?.store?.update?.since ?? 'none'); });
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await until('the window has it', () => told.includes('none'));
  await until('nothing more is told', async () => { const { length } = told; await new Promise((done) => { setTimeout(done, 600); }); return told.length === length; });
  await next(s, w); // a search, and no window asks for the list of plugins
  await until('the new version is told', () => told.at(-1) === '2026-12-24');
});
test('a file that is changed while the update is under way stops it', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w);
  const { shown } = await look(w, 'ada.hi');
  const real = w.plugins.replace.bind(w.plugins);
  w.plugins.replace = (name, run) => { w.write('hi/index.html', 'changed just now'); return real(name, run); };
  await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('conflict', /changed just now/));
  assert.deepEqual(whole(w, 'hi'), { ...ONE, 'index.html': 'changed just now' });
  assert.deepEqual(bins(w), []);
});

test('a folder of which the new version changes only the capital letters keeps what is one\'s own in it', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', { 'index.html': 'one', 'Data/list.txt': 'one' });
  await install(w, 'ada.hi');
  w.write('hi/Data/mine.txt', 'my own');
  w.write('hi/Data/Deep/more.txt', 'my own too');
  mkdirSync(path.join(w.dir('hi'), 'Data', 'Empty'));
  await next(s, w, { 'index.html': 'two', 'data/list.txt': 'two' });
  assert.equal((await look(w, 'ada.hi')).update?.changedHere, 0);
  await install(w, 'ada.hi');
  assert.deepEqual(whole(w, 'hi'), { 'index.html': 'two', 'data/list.txt': 'two', 'data/mine.txt': 'my own', 'data/Deep/more.txt': 'my own too' });
  assert.deepEqual(readdirSync(path.join(w.dir('hi'), 'data')).sort(), ['Deep', 'Empty', 'list.txt', 'mine.txt']);
});

test('when one\'s own files cannot be copied, that is said in plain words, and the next try works', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  w.write('hi/mine.txt', 'my own');
  await next(s, w);
  const { shown } = await look(w, 'ada.hi');
  const real = w.plugins.replace.bind(w.plugins);
  w.plugins.replace = (name, run) => { w.write(`${inPlugins(w).find((one) => one.startsWith('.store-'))}/mine.txt`, 'in the way'); return real(name, run); };
  await assert.rejects(w.store.install('ada.hi', CLICK, { shown }), refused('internal', /could not be written on this PC, so nothing was installed \(EEXIST\)/));
  assert.deepEqual(whole(w, 'hi'), { ...ONE, 'mine.txt': 'my own' });
  w.plugins.replace = real;
  await install(w, 'ada.hi');
  assert.deepEqual(whole(w, 'hi'), { ...TWO, 'mine.txt': 'my own' });
  assert.equal(notWritten(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })).message, 'There is no room left on this PC, so nothing was installed.');
});

test('one more file that would be lost, after the person read how many, asks again', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w);
  const { shown, update } = await look(w, 'ada.hi');
  assert.equal(update?.changedHere, 0);
  w.write('hi/index.html', 'changed here');
  const again = await w.store.install('ada.hi', CLICK, { shown });
  assert.equal(again.step === 'look' && again.update?.changedHere, 1);
  assert.equal(String(read(w, 'hi', 'index.html')), 'changed here');
});

test('a new version of a program says that it is new code, and what grew', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w, { ...TWO, 'plugin.json': '{"title":"Hi","internet":true}', 'plugin.js': version('two') });
  // What the list says of a plugin has to be what its folder says.
  await assert.rejects(look(w, 'ada.hi'), refused('conflict'));
  s.entries[0].internet = true;
  s.list();
  later(w);
  const seen = await look(w, 'ada.hi');
  assert.deepEqual([seen.program, seen.internet, seen.ask], [true, true, true]);
  assert.equal(seen.update?.grew.length, 2);
  assert.equal((await w.store.install('ada.hi', CLICK, { shown: seen.shown })).step, 'look', 'without the tick it is shown again');
});

test('the running program of the old version ends, the new one runs, and no old one is left', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', { 'plugin.js': version('one') });
  await install(w, 'ada.hi');
  await until('the first version runs', () => w.tools.has('plugin.hi.which'));
  await next(s, w, { 'plugin.js': version('two') });
  await install(w, 'ada.hi');
  await until('the second version runs', () => w.ran().some((run) => run.name === 'two'));
  await until('its tool answers', async () => /\ntwo$/.test(await w.call('plugin.hi.which').catch(() => '')));
  assert.equal(w.up(), 1);
  assert.equal(bins(w).length, 1);
});

test('a link in the folder stops an update before anything moves', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  const mine = path.join(path.dirname(w.dir('.')), 'mine.txt');
  writeFileSync(mine, 'elsewhere');
  linkSync(mine, path.join(w.dir('hi'), 'mine.txt'));
  await next(s, w);
  await assert.rejects(look(w, 'ada.hi'), refused('conflict', /holds a link/));
  assert.equal(whole(w, 'hi')['index.html'], 'one');
});

test('without a Recycle Bin the new version runs, and the old folder waits until there is one', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w);
  w.state.noBin = true;
  await install(w, 'ada.hi');
  assert.deepEqual(whole(w, 'hi'), TWO);
  assert.ok(inPlugins(w).some((name) => name.startsWith('.')), 'the old one is kept');
  assert.equal((await w.plugins.list()).length, 1, 'and is no plugin');
  w.state.noBin = false;
  await w.store.tick();
  assert.deepEqual(inPlugins(w).filter((name) => name !== '.removed'), ['hi']);
  assert.equal(bins(w).length, 1);
});

for (const at of ['move', 'record']) {
  test(`a run that ends before "${at}" of a first install leaves the plugin whole or not at all`, async (t) => {
    let crash = true;
    const { s, w } = await market(t, { store: { step: (name) => { if (crash && name === at) throw new Crash(); } } });
    s.put('ada.hi', ONE);
    await assert.rejects(install(w, 'ada.hi'), Crash);
    crash = false;
    await w.quit();
    const again = w.next();
    await until('the leftovers are gone', () => !inPlugins(again).some((name) => name.startsWith('.store-')));
    const list = await again.plugins.list();
    if (at === 'move') assert.deepEqual([list, inPlugins(again)], [[], []]);
    else {
      assert.deepEqual(whole(again, 'hi'), ONE);
      assert.equal(list[0].store?.id, 'ada.hi', 'and it knows where it came from');
    }
    assert.deepEqual(again.kv.list('plugin-store', 'swap:'), []);
    if (at === 'move') assert.equal(await install(again, 'ada.hi'), 'hi');
  });
}

for (const [at, left] of [['away', ONE], ['move', ONE], ['record', TWO], ['bin', TWO]] as const) {
  test(`a run that ends before "${at}" of an update leaves the ${left === ONE ? 'old' : 'new'} version whole`, async (t) => {
    let crash = false;
    const { s, w } = await market(t, { store: { step: (name) => { if (crash && name === at) throw new Crash(); } } });
    s.put('ada.hi', ONE);
    await install(w, 'ada.hi');
    w.write('hi/mine.txt', 'my own');
    await next(s, w);
    crash = true;
    await assert.rejects(install(w, 'ada.hi'), Crash);
    if (at === 'move') assert.ok(!existsSync(w.dir('hi')), 'this is the moment in which the place is empty');
    crash = false;
    await w.quit();
    const again = w.next();
    assert.deepEqual(whole(again, 'hi'), { ...left, 'mine.txt': 'my own' }, 'at once, before a program starts');
    const [info, ...more] = await again.plugins.list();
    assert.deepEqual([info.store?.id, info.store?.since, more], ['ada.hi', left === ONE ? '2026-12-21' : '2026-12-24', []]);
    await until('nothing is left over', () => inPlugins(again).filter((name) => name !== '.removed').length === 1);
    assert.equal(bins(again).length, left === ONE ? 0 : 1);
    assert.deepEqual([again.kv.list('plugin-store', 'swap:'), again.kv.list('plugin-store', 'old:')], [[], []]);
  });
}

test('installed again after an update broke off, and then removed: the folder of before does not come back', async (t) => {
  let crash = false;
  const { s, w } = await market(t, { store: { step: (name) => { if (crash && name === 'move') throw new Crash(); } } });
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w);
  crash = true;
  await assert.rejects(install(w, 'ada.hi'), Crash);
  crash = false;
  assert.equal(w.store.aside('ada.hi'), true);
  assert.ok((await look(w, 'ada.hi')).update, 'the earlier folder is put back before the new install');
  assert.deepEqual(whole(w, 'hi'), ONE);
  assert.equal(await install(w, 'ada.hi'), 'hi');
  assert.deepEqual(whole(w, 'hi'), TWO);
  assert.equal(bins(w).length, 1, 'only the old version went to the Recycle Bin');
  assert.equal(w.store.aside('ada.hi'), false);
  await w.plugins.remove('hi');
  await w.store.tick();
  assert.deepEqual(inPlugins(w).filter((name) => name !== '.removed'), []);
  assert.deepEqual([bins(w).length, w.kv.list('plugin-store', 'swap:'), w.kv.list('plugin-store', 'old:')], [2, [], []]);
});

test('an install only on other PCs neither needs nor moves a local folder waiting to be restored', async (t) => {
  let held = false;
  const { s, w } = await market(t, { store: { step: (name) => { if (held && (name === 'move' || name === 'back')) throw new Error('in use'); } } });
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w);
  held = true;
  await assert.rejects(install(w, 'ada.hi'), /in use/);
  const look = await w.store.forOthers('ada.hi', CLICK, {}, false);
  assert.equal(look.step, 'look');
  held = false;
  const answer = await w.store.forOthers('ada.hi', CLICK, { shown: look.shown, agreed: true }, false);
  assert.equal(answer.step, 'order');
  assert.equal(w.store.aside('ada.hi'), true);
  assert.equal(existsSync(w.dir('hi')), false);
  await w.store.tick();
  assert.deepEqual(whole(w, 'hi'), ONE);
});

test('an update that cannot take its place puts the old version back', async (t) => {
  let fail = false;
  const { s, w } = await market(t, { store: { step: (name) => { if (fail && name === 'move') throw new Error('the disk said no'); } } });
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await next(s, w);
  fail = true;
  await assert.rejects(install(w, 'ada.hi'));
  fail = false;
  assert.deepEqual(whole(w, 'hi'), ONE);
  assert.deepEqual([inPlugins(w).filter((name) => name.startsWith('.replaced-')), w.kv.list('plugin-store', 'swap:')], [[], []], 'and nothing is left to end');
  assert.equal((await w.plugins.list())[0].store?.since, '2026-12-21');
  await install(w, 'ada.hi');
  assert.deepEqual(whole(w, 'hi'), TWO);
});

test('installed again while the folder of before could not get back into its place: first it does, with one\'s own files', async (t) => {
  let held = false;
  const { s, w } = await market(t, { store: { step: (name) => { if (held && (name === 'move' || name === 'back')) throw new Error('the disk said no'); } } });
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  w.write('hi/mine.txt', 'my own');
  await next(s, w);
  held = true;
  await assert.rejects(install(w, 'ada.hi'), /the disk said no/);
  assert.ok(!existsSync(w.dir('hi')), 'its place is empty');
  await assert.rejects(look(w, 'ada.hi'), refused('conflict', /still holds its folder from before/));
  assert.deepEqual([w.store.waiting(), w.plugins.here()?.has('hi'), w.plugins.notGone()?.has('hi')], [['hi'], false, true], 'not there, and not removed either');
  held = false;
  assert.equal((await look(w, 'ada.hi')).update?.changedHere, 0, 'it is an update again, not a new plugin');
  assert.deepEqual(whole(w, 'hi'), { ...ONE, 'mine.txt': 'my own' });
  assert.deepEqual(w.store.waiting(), []);
  await install(w, 'ada.hi');
  assert.deepEqual(whole(w, 'hi'), { ...TWO, 'mine.txt': 'my own' });
  assert.equal(bins(w).length, 1);
  assert.deepEqual([w.kv.list('plugin-store', 'swap:'), w.kv.list('plugin-store', 'old:')], [[], []]);
});

test('the record holds only for the folder the store made', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  // Renamed in the file explorer: still that folder.
  renameSync(w.dir('hi'), w.dir('hello'));
  await until('the new name is seen', async () => (await w.plugins.list())[0]?.id === 'hello');
  assert.equal((await w.plugins.list())[0].store?.id, 'ada.hi');
  // Another folder with the old name, and then with the new one: not from the store.
  rmSync(w.dir('hello'), { recursive: true });
  mkdirSync(w.dir('hello'));
  w.write('hello/index.html', 'somebody else');
  await until('it is seen', async () => (await w.plugins.list())[0]?.title !== 'Hi');
  assert.equal((await w.plugins.list())[0].store, undefined);
  assert.equal((await look(w, 'ada.hi')).update, undefined, 'so the plugin can be installed anew');
});

test('removing a plugin removes its record, also for a folder of that name later', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  await w.plugins.remove('hi');
  assert.deepEqual(w.kv.list('plugin-store', 'record:'), []);
  w.write('hi/index.html', 'mine');
  await until('it is seen', async () => (await w.plugins.list()).length === 1);
  assert.equal((await w.plugins.list())[0].store, undefined);
});

test('an agent updates by calling twice, and its call says what would be lost', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.hi', ONE);
  await install(w, 'ada.hi');
  w.write('hi/index.html', 'changed here');
  await next(s, w);
  const first = await w.store.install('ada.hi', agentOf('ag_1'));
  assert.equal(first.step === 'look' && first.update?.changedHere, 1);
  assert.equal((await w.store.install('ada.hi', agentOf('ag_1'))).step, 'done');
  assert.deepEqual(whole(w, 'hi'), TWO);
});
