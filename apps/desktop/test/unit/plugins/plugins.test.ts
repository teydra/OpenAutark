// The plugins in <data>/plugins through their methods (rpc/handlers/plugins.ts, plugins/service.ts): from an empty folder to
// a dashboard, a folder half written, the web only when it may, adding, removing, what a dashboard keeps, and who may call.
// Owns: these assertions only. Never: a file outside its own temporary folder; the Recycle Bin is a fake.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { withoutPlugin } from '../../../src/shared/model/plugins.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { sandboxTokens } from '../../../src/runtime/http/sandbox-token.ts';
import { SANDBOX_CSP } from '../../../src/runtime/http/static.ts';
import { ADD_LIMITS, addFolder } from '../../../src/runtime/plugins/copy.ts';
import { afterRemove } from '../../../src/runtime/plugins/removed.ts';
import { PLUGIN_WEB_CSP, Plugins } from '../../../src/runtime/plugins/service.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { register } from '../../../src/runtime/rpc/handlers/plugins.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { pluginData, resolveNeed } from '../../../src/runtime/security/rpc-needs.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const PERSON = { kind: 'owner', person: true, desktop: true };

function setup(t: TestContext, options: { watch?: boolean; buildMs?: number } = {}) {
  const temp = tempDir('wf-plugins-');
  const dataDir = path.join(temp.dir, 'data');
  mkdirSync(dataDir);
  const time = clock();
  const recorder = recordingBus();
  const root = new RootWatcher({ root: dataDir, clock: time, ...(options.watch ? {} : { watch: false as const }), debounceMs: 1, maxWaitMs: 5 });
  root.start();
  const state = { paused: [] as string[], held: false, bin: [] as string[], noBin: false, forgotten: [] as string[] };
  const db = memoryDb();
  const paths = { data: dataDir, temp: path.join(temp.dir, 'tmp') };
  const plugins = new Plugins({
    afterRemove: afterRemove(db, paths),
    dataDir, root, bus: recorder.bus, paused: () => state.paused, webHeld: () => state.held,
    trash: () => state.noBin ? undefined : async (folder) => { state.bin.push(folder); renameSync(folder, path.join(temp.dir, `bin-${state.bin.length}`)); },
    forgetChoice: (id) => { state.forgotten.push(id); }, buildMs: options.buildMs,
  });
  plugins.start();
  const services = { plugins, db, clock: time, bus: recorder.bus, paths } as unknown as RuntimeServices;
  const table = new HandlerTable();
  register(table);
  const call = async <T>(method: string, params: unknown = {}, scope: unknown = PERSON): Promise<T> =>
    await table.get(method as never)!.handler(params as never, { services, scope, extras: { ui: { sandboxHelper: async () => 'HELPER' } } } as never) as T;
  t.after(() => { plugins.stop(); root.stop(); db.close(); temp.cleanup(); });
  const write = (name: string, content: string | Buffer): void => {
    const file = path.join(dataDir, 'plugins', name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const list = () => call<PluginInfo[]>('plugins.list');
  return { temp, dataDir, dir: path.join(dataDir, 'plugins'), table, services, call, write, list, state, recorder, plugins };
}

const until = async (what: () => boolean, ms = 5000): Promise<void> => {
  for (const end = Date.now() + ms; !what();) {
    if (Date.now() > end) assert.fail('it did not come in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const code = (expected: string) => (error: unknown): boolean => (error as { code?: string }).code === expected;

test('a page that ran into its time limit is not built again on every open, only when its folder changes or after a while', async (t) => {
  const { write, call, list, plugins } = setup(t, { buildMs: 40 });
  const slow = (title: string): string => `<title>${title}</title>${'<div class="a" style="color:red"><img src="data:,"></div>'.repeat(120_000)}`;
  write('slow/index.html', slow('Slow'));
  assert.match((await list())[0].problem!, /takes too long to put together/);
  const known = (plugins as unknown as { known: Map<string, { late?: number }> }).known;
  const first = known.get('slow')!.late!;
  await new Promise((resolve) => setTimeout(resolve, 5));
  for (let i = 0; i < 3; i++) await assert.rejects(call('plugins.open', { id: 'slow' }), /takes too long to put together/);
  assert.equal(known.get('slow')!.late, first, 'no open tried again');

  known.get('slow')!.late = Date.now() - 61_000;
  await assert.rejects(call('plugins.open', { id: 'slow' }), /takes too long to put together/);
  assert.ok(known.get('slow')!.late! >= first, 'after a while it is tried again');

  // The usual limit from here on: on a busy PC a small page can take 40 ms too, and then the folder's own name stands in its row.
  (plugins as unknown as { deps: { buildMs?: number } }).deps.buildMs = undefined;
  write('slow/index.html', '<title>Quick</title>quick now');
  assert.equal((await list())[0].title, 'Quick');
  assert.match((await call<{ html: string }>('plugins.open', { id: 'slow' })).html, /quick now/);
});

test('one plugin never takes the list from the others: a page with faults without end, and a folder that cannot be read', async (t) => {
  const { list, write, call, plugins, state } = setup(t);
  write('good/index.html', '<title>Good</title>hello');
  write('endless/index.html', Array.from({ length: 200_000 }, (_, i) => `<a href=${i}.html>x</a>`).join(''));
  assert.deepEqual((await list()).map((item) => item.id).sort(), ['endless', 'good']);

  const inside = plugins as unknown as { look(id: string, folder: string): Promise<unknown> };
  const look = inside.look.bind(plugins);
  inside.look = async (id, folder) => { if (id === 'endless') throw new Error('the disk is gone'); return look(id, folder); };
  const [endless, good] = (await list()).sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.equal(good.title, 'Good');
  assert.equal(endless.problem, 'This plugin cannot be read: the disk is gone.');
  assert.equal(endless.dashboard, undefined);
  await call('plugins.remove', { id: 'endless' });
  assert.equal(state.bin.length, 1, 'and it can still be removed');
});

test('a plugin has its right name before anybody asked for the list: its code may speak by then', async (t) => {
  const { list, write, dir, plugins } = setup(t);
  write('kiosk/plugin.json', '{ "title": "Kiosk hours" }');
  write('kiosk/plugin.js', 'export default () => {};');
  write('my-day/index.html', '<title>Day</title>hello');
  write('coffee-club/plugin.js', 'export default () => {};');
  write('half-done/plugin.json', '{ "title": ');
  const ids = ['kiosk', 'my-day', 'coffee-club', 'half-done'];
  const before = ids.map((id) => plugins.title(id));
  assert.deepEqual(before.slice(0, 2), ['Kiosk hours', 'Day']);
  const listed = new Map((await list()).map((item) => [item.id, item.title]));
  assert.deepEqual(before, ids.map((id) => listed.get(id)), 'the list says the same');
  rmSync(path.join(dir, 'kiosk'), { recursive: true });
  await list();
  assert.notEqual(plugins.title('kiosk'), 'Kiosk hours', 'a folder that is gone leaves no name behind');
});

test('what cannot be read just now is not gone: no empty list, and the plugin keeps its row and its name', async (t) => {
  const { list, write, dir, recorder, plugins } = setup(t);
  write('my-day/index.html', '<title>Day</title>hello');
  assert.equal((await list())[0].title, 'Day');
  /** Lets one read fail for `what` as Windows does when a file is locked or too many are open. */
  const failing = (name: 'readdir' | 'lstat', what: string, code: string) => {
    const real = fsp[name] as (...args: unknown[]) => Promise<unknown>;
    const mock = t.mock.method(fsp, name, (async (...args: unknown[]) => {
      if (args[0] === what) throw Object.assign(new Error(`${code}: no`), { code });
      return real(...args);
    }) as never);
    syncBuiltinESMExports();
    return () => { mock.mock.restore(); syncBuiltinESMExports(); };
  };

  for (const why of ['EMFILE', 'EPERM', 'EBUSY']) {
    const over = failing('readdir', dir, why);
    try {
      const told = recorder.events.length;
      await assert.rejects(list(), { code: why });
      plugins.changed();
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(recorder.events.slice(told).filter((event) => event.event === 'plugins.updated').length, 0, 'no window hears of an empty list');
    } finally { over(); }
  }
  const over = failing('lstat', path.join(dir, 'my-day'), 'EPERM');
  try {
    const [day] = await list();
    assert.deepEqual([day.id, day.title, day.problem], ['my-day', 'Day', 'This plugin cannot be read: EPERM: no.']);
  } finally { over(); }
  assert.equal((await list())[0].problem, undefined);
  rmSync(dir, { recursive: true });
  assert.deepEqual(await list(), [], 'no folder is no plugins');
  writeFileSync(dir, 'a file');
  assert.deepEqual(await list(), []);
});

test('from an empty folder to a dashboard, one step after the other', async (t) => {
  const { list, write, call, dir } = setup(t);
  assert.deepEqual(await list(), [], 'no folder yet');
  mkdirSync(path.join(dir, 'my-day'), { recursive: true });
  const [empty] = await list();
  assert.equal(empty.id, 'my-day');
  assert.equal(empty.title, 'My day');
  assert.equal(empty.dashboard, undefined);
  assert.match(empty.problem ?? '', /Add a file index\.html/);
  await assert.rejects(call('plugins.open', { id: 'my-day' }), code('not_found'));

  write('my-day/index.html', '<title>Today</title><script src="app.js"></script><p>Hello</p>');
  assert.match((await list())[0].problem ?? '', /"app\.js", but there is no such file/);
  write('my-day/app.js', 'wf.ready()');
  const [ready] = await list();
  assert.equal(ready.problem, undefined);
  assert.equal(ready.title, 'Today');
  assert.equal(ready.dashboard, 'index.html');
  assert.equal(ready.internet, false);
  const { html, policy } = await call<{ html: string; policy: string }>('plugins.open', { id: 'my-day' });
  assert.equal(policy, SANDBOX_CSP);
  assert.match(policy, /sandbox allow-scripts allow-forms/);
  assert.ok(html.indexOf('HELPER') < html.indexOf('wf.ready()'));

  write('my-day/plugin.json', '{"title":"Mine","about":"Shows my day","icon":"sun","dashboard":"index.html","internet":true}');
  const [full] = await list();
  assert.deepEqual([full.title, full.about, full.icon, full.internet, full.internetHeld], ['Mine', 'Shows my day', 'sun', true, undefined]);
  assert.equal((await call<{ policy: string }>('plugins.open', { id: 'my-day' })).policy, PLUGIN_WEB_CSP);
});

test('a title is what the person sees: no sign that hides or turns the letters, from plugin.json, from the page or from the folder', async (t) => {
  const { list, write } = setup(t);
  write('one/plugin.json', JSON.stringify({ title: 'Good\u202Ekrow\u200B', about: 'By \u2066Autark\u2069' }));
  write('one/index.html', 'x');
  write('two/index.html', `<title>&#x202E;Calm&#8203; week${' long'.repeat(40)}</title>x`);
  write('thr\u200Bee/index.html', '<title>&#x200B;</title>x');
  const [one, three, two] = (await list()).sort((a, b) => (a.title < b.title ? 1 : -1)).sort((a, b) => a.title.length - b.title.length).map(({ title, about }) => ({ title, about }));
  assert.deepEqual([one, three], [{ title: 'Three', about: undefined }, { title: 'Goodkrow', about: 'By Autark' }]);
  assert.match(two.title, /^Calm week long.+\u2026$/);
  assert.equal(two.title.length, 80);
});
test('the web stays off while the mode holds it, and a paused plugin says so', async (t) => {
  const { list, write, call, state } = setup(t);
  write('a/index.html', '<p>a</p>');
  write('a/plugin.json', '{"internet":true}');
  state.held = true;
  state.paused = ['a'];
  const [info] = await list();
  assert.equal(info.internetHeld, true);
  assert.equal(info.paused, true);
  assert.equal((await call<{ policy: string }>('plugins.open', { id: 'a' })).policy, SANDBOX_CSP);
});

test('a plugin can say that its dashboard is for PCs only or for phones only; a wrong word is named and it shows on both', async (t) => {
  const { list, write } = setup(t);
  write('a/index.html', '<p>a</p>');
  const [plain] = await list();
  assert.equal('devices' in plain, false);
  for (const devices of ['pc', 'phone']) {
    write('a/plugin.json', JSON.stringify({ devices, about: `for ${devices}` }));
    const [info] = await list();
    assert.deepEqual([info.devices, info.problem], [devices, undefined]);
  }
  for (const devices of ['tablet', ['pc'], true]) {
    write('a/plugin.json', JSON.stringify({ devices, about: `wrong ${String(devices)}` }));
    const [info] = await list();
    assert.equal('devices' in info, false);
    assert.match(info.problem ?? '', /"devices" has to be "pc" or "phone"/);
  }
});

test('broken and wrong entries: the last good plugin.json stays, every problem names the file', async (t) => {
  const { list, write } = setup(t);
  write('a/index.html', '<p>a</p>');
  write('a/plugin.json', '{"title":"Good"}');
  assert.equal((await list())[0].title, 'Good');
  write('a/plugin.json', '{"title":"Good", "'); // distinct size even on a disk with the same timestamp for both writes
  const [broken] = await list();
  assert.equal(broken.title, 'Good');
  assert.match(broken.problem ?? '', /^plugin\.json: /);
  write('a/plugin.json', '{"title":5,"internet":"yes","dashboard":"../../x.html"}');
  const [wrong] = await list();
  assert.equal(wrong.internet, false);
  assert.match(wrong.problem ?? '', /"title" has to be a text/);
  assert.match(wrong.problem ?? '', /true or false/);
  assert.match(wrong.problem ?? '', /HTML file in the plugin's folder/);
  assert.equal(wrong.dashboard, undefined);
});

test('a state that is gone a moment later is never an error', async (t) => {
  const { list, write, call, dir } = setup(t);
  write('a/index.html', '<p>old</p>');
  await call('plugins.open', { id: 'a' });
  write('a/index.html', '');
  const ahead = new Date(Date.now() + 60_000); // the file clock is ahead, but the write is still fresh
  utimesSync(path.join(dir, 'a', 'index.html'), ahead, ahead);
  const during = list();
  setTimeout(() => write('a/index.html', '<p>new</p>'), 150);
  assert.equal((await during)[0].problem, undefined);
  assert.match((await call<{ html: string }>('plugins.open', { id: 'a' })).html, /new/);
  write('a/index.html', '');
  assert.match((await call<{ html: string }>('plugins.open', { id: 'a' })).html, /new/, 'an empty page shows its last good version');
  rmSync(path.join(dir, 'a'), { recursive: true });
  await assert.rejects(call('plugins.open', { id: 'a' }), code('not_found'));
});

test('only real folders are plugins, and an id never leads anywhere else', async (t) => {
  const { list, write, call, temp, dir } = setup(t);
  write('b/index.html', '<p>b</p>');
  write('.hidden/index.html', 'x');
  write('node_modules/index.html', 'x');
  write('file.html', 'x');
  const other = path.join(temp.dir, 'other');
  mkdirSync(other);
  writeFileSync(path.join(other, 'index.html'), 'x');
  const link = path.join(dir, 'link');
  symlinkSync(other, link, 'junction');
  try {
    assert.deepEqual((await list()).map((info) => info.id), ['b']);
    for (const id of ['link', '..', '../../other', 'b/../b', '.hidden', 'file.html', other]) {
      for (const method of ['plugins.open', 'plugins.remove', 'plugins.link', 'plugins.state']) await assert.rejects(call(method, { id }), code('not_found'), `${method} ${id}`);
    }
  } finally { unlinkSync(link); }
});

test('an error a dashboard ran into stands in the problem until it runs without one or the folder changes', async (t) => {
  const { list, write, call } = setup(t);
  write('a/index.html', '<p>a</p>');
  await list();
  await call('plugins.failed', { id: 'a', error: 'x is not\n defined (app.js:3)' });
  assert.match((await list())[0].problem ?? '', /ran into an error: x is not defined \(app\.js:3\)/);
  await call('plugins.failed', { id: 'a', error: '' });
  assert.equal((await list())[0].problem, undefined);
  await call('plugins.failed', { id: 'a', error: 'again' });
  write('a/index.html', '<p>changed</p>');
  assert.equal((await list())[0].problem, undefined);
  await assert.rejects(call('plugins.failed', { id: 'a' }), code('bad_request'));
});

test('what a dashboard keeps is its own, has a limit and goes when the person removes the plugin', async (t) => {
  const { write, call } = setup(t);
  write('a/index.html', 'a');
  write('b/index.html', 'b');
  assert.deepEqual(await call('plugins.state', { id: 'a' }), { state: null });
  await call('plugins.keep', { id: 'a', state: { done: [1, 'ü'] } });
  assert.deepEqual(await call('plugins.state', { id: 'a' }), { state: { done: [1, 'ü'] } });
  assert.deepEqual(await call('plugins.state', { id: 'b' }), { state: null });
  await assert.rejects(call('plugins.keep', { id: 'a', state: 'x'.repeat(256 * 1024 + 1) }), code('bad_request'));
  await assert.rejects(call('plugins.keep', { id: 'a' }), code('bad_request'));
  await call('plugins.remove', { id: 'a' });
  write('a/index.html', 'a again');
  assert.deepEqual(await call('plugins.state', { id: 'a' }), { state: null });
});

test('remove puts exactly the listed folder into the Recycle Bin', async (t) => {
  const { list, write, call, state, dir } = setup(t);
  write('a/index.html', 'a');
  write('b/index.html', 'b');
  assert.deepEqual(await call('plugins.remove', { id: 'a' }), { ok: true });
  assert.deepEqual(state.bin, [path.join(dir, 'a')]);
  assert.deepEqual((await list()).map((info) => info.id), ['b']);
  assert.deepEqual(state.forgotten, ['a'], 'and it leaves the settings');
  await assert.rejects(call('plugins.remove', { id: 'a' }), code('not_found'));
  assert.deepEqual(state.forgotten, ['a']);
});

test('without a Recycle Bin a removed folder is kept in plugins/.removed, which no list shows', async (t) => {
  const { list, write, call, state, dir } = setup(t);
  state.noBin = true;
  for (const word of ['first', 'second']) {
    write('a/index.html', word);
    assert.deepEqual((await list()).map((info) => info.id), ['a']);
    await call('plugins.remove', { id: 'a' });
    assert.deepEqual(await list(), []);
  }
  assert.equal(readFileSync(path.join(dir, '.removed', 'a', 'index.html'), 'utf8'), 'first');
  assert.equal(readFileSync(path.join(dir, '.removed', 'a-2', 'index.html'), 'utf8'), 'second');
});

test('what the settings say after a plugin is removed: neither paused nor in any bar\'s lists, the rest as it was', () => {
  const choice = { paused: ['a', 'b'], bars: { self: { off: ['a'], order: ['b', 'a'] }, dev_phone: { order: ['b'] } } };
  assert.deepEqual(withoutPlugin(choice, 'a'), { paused: ['b'], bars: { self: { off: [], order: ['b'] } } });
  assert.deepEqual(withoutPlugin(choice, 'b'), { paused: ['a'], bars: { self: { off: ['a'], order: ['a'] }, dev_phone: { order: [] } } });
  assert.equal(withoutPlugin(choice, 'c'), undefined);
  assert.deepEqual(withoutPlugin({ paused: [], only: { a: ['self'], b: [] } }, 'a'), { only: { a: null } }, 'nor for which devices it was');
  assert.deepEqual(withoutPlugin({ paused: [], only: { a: ['self'], b: [] } }, 'b'), { only: { b: null } });
  assert.equal(withoutPlugin({ paused: [], only: { a: ['self'] } }, 'constructor'), undefined);
  assert.equal(withoutPlugin({ paused: [] }, 'a'), undefined);
  assert.equal(withoutPlugin(undefined, 'a'), undefined);
});

test('add copies a folder of this PC, without what does not belong in it', async (t) => {
  const { list, call, temp, dataDir, dir, write } = setup(t);
  const from = path.join(temp.dir, 'My plugin');
  mkdirSync(path.join(from, 'node_modules', 'x'), { recursive: true });
  mkdirSync(path.join(from, '.git'));
  mkdirSync(path.join(from, 'img'));
  writeFileSync(path.join(from, 'index.html'), '<p>x</p>');
  writeFileSync(path.join(from, 'img', 'a.txt'), 'a');
  writeFileSync(path.join(from, 'node_modules', 'x', 'i.js'), 'x');
  assert.deepEqual(await call('plugins.add', { path: from }), { id: 'My plugin' });
  assert.deepEqual(await call('plugins.add', { path: from }), { id: 'My plugin-2' });
  assert.deepEqual((await list()).map((info) => info.id), ['My plugin', 'My plugin-2']);
  assert.ok(existsSync(path.join(dir, 'My plugin', 'img', 'a.txt')));
  assert.ok(!existsSync(path.join(dir, 'My plugin', 'node_modules')) && !existsSync(path.join(dir, 'My plugin', '.git')));
  write('own/index.html', 'x');
  writeFileSync(path.join(temp.dir, 'index.html'), 'x');
  const empty = path.join(temp.dir, 'nothing');
  mkdirSync(empty);
  for (const refused of [temp.dir, dataDir, dir, path.join(dir, 'own'), empty, 'My plugin', path.join(from, 'index.html')]) await assert.rejects(call('plugins.add', { path: refused }), code('bad_request'), refused);
  await assert.rejects(call('plugins.add', { path: path.join(temp.dir, 'gone') }), code('not_found'));
  await assert.rejects(addFolder(from, dataDir, { ...ADD_LIMITS, files: 2 }), /more than 2 files/);
  await assert.rejects(addFolder(from, dataDir, { ...ADD_LIMITS, bytes: 3 }), /larger than/);
  assert.equal((await list()).length, 3, 'a refused one leaves nothing behind');
});

test('a folder with a program of its own is not copied before the person has read so, and the answer names its file', async (t) => {
  const { list, call, temp, dir } = setup(t);
  const given = (name: string, ...files: string[]): string => {
    for (const file of files) { mkdirSync(path.dirname(path.join(temp.dir, name, file)), { recursive: true }); writeFileSync(path.join(temp.dir, name, file), 'export default () => {};'); }
    return path.join(temp.dir, name);
  };
  for (const file of ['plugin.ts', 'plugin.js']) {
    const from = given(file.replace('.', '-'), 'index.html', file);
    assert.deepEqual(await call('plugins.add', { path: from }), { program: file });
    assert.deepEqual(await call('plugins.add', { path: from, program: false }), { program: file });
  }
  assert.ok(!existsSync(path.join(dir, 'plugin-ts')) && !(await list()).length, 'nothing was copied');
  assert.deepEqual(await call('plugins.add', { path: path.join(temp.dir, 'plugin-ts'), program: true }), { id: 'plugin-ts' });
  assert.deepEqual(await call('plugins.add', { path: given('alone', 'plugin.ts'), program: true }), { id: 'alone' }, 'a program alone is a whole plugin');
  assert.deepEqual(await call('plugins.add', { path: given('page', 'index.html', 'src/plugin.ts') }), { id: 'page' }, 'only the file Autark would start counts');
  assert.deepEqual((await list()).map((info) => info.id).sort(), ['alone', 'page', 'plugin-ts']);
});

test('who may call: a dashboard is open, removing is a setup step, adding is the person at this PC', async (t) => {
  const { table, call, temp } = setup(t);
  const rules = (method: string) => [table.needOf(method), table.get(method)?.rule.secure];
  for (const method of ['plugins.list', 'plugins.open', 'plugins.link', 'plugins.state', 'plugins.failed']) assert.deepEqual(rules(method), ['open', true], method);
  assert.deepEqual(rules('plugins.keep'), [pluginData, true]);
  assert.deepEqual(resolveNeed(pluginData, { id: 'a', state: 1 }), { kind: 'open' }, 'the plugin itself writes what it keeps');
  assert.deepEqual(resolveNeed(pluginData, { id: 'a', state: 1 }, '2.1.1'), { kind: 'switch', capability: 'setup' }, 'an agent changes a plugin with it');
  assert.deepEqual(rules('plugins.remove'), ['setup', true]);
  assert.deepEqual(rules('plugins.add'), ['person-secure', true]);
  for (const scope of [{ kind: 'device' }, { kind: 'owner', agentId: '2.1.1' }, { kind: 'owner', person: true }]) await assert.rejects(call('plugins.add', { path: temp.dir }, scope), code('forbidden'));
});

test('link: a token for exactly this plugin', async (t) => {
  const { write, call, services } = setup(t);
  write('My day/index.html', 'x');
  const { url } = await call<{ url: string }>('plugins.link', { id: 'My day' });
  const query = new URL(url, 'http://x').searchParams;
  assert.match(url, /^\/sandbox\/plugin\?/);
  assert.ok(sandboxTokens(services).verifyPlugin(query.get('p')!, query.get('e'), query.get('t')));
  assert.ok(!sandboxTokens(services).verifyPlugin('other', query.get('e'), query.get('t')));
});

test('every window hears of a removal, also when the plugin came and went between two looks at the list', async (t) => {
  const { write, call, recorder, plugins } = setup(t);
  write('stays/index.html', 'x');
  plugins.changed();
  await until(() => recorder.of('plugins.updated').length === 1);
  write('a/index.html', 'x');
  await call('plugins.remove', { id: 'a' });
  await until(() => recorder.of('plugins.updated').length === 2);
});

test('a change deep in a plugin\'s folder reaches every window, watched for real', async (t) => {
  const { write, recorder, list } = setup(t, { watch: true });
  write('a/index.html', '<script src="js/deep/app.js"></script>');
  write('a/js/deep/app.js', 'one');
  await list();
  await until(() => recorder.of('plugins.updated').length > 0);
  await new Promise((resolve) => setTimeout(resolve, 700));
  const before = recorder.of('plugins.updated').length;
  write('a/js/deep/app.js', 'two and more');
  await until(() => recorder.of('plugins.updated').length > before);
  const last = recorder.of('plugins.updated').at(-1) as { plugins: PluginInfo[] };
  assert.deepEqual(last.plugins.map((info) => [info.id, info.problem]), [['a', undefined]]);
});
