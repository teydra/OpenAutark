// What the person fills in, all the way to a plugin's own program and back: the wiring of the app (plugins/compose.ts) with a
// real folder, a real process, the real vault and the real server. Stand-ins: the keychain, the Recycle Bin, the linked PCs.
// Owns: where a key may turn up, what a missing value holds back, how often the program starts, and what Remove takes along.
// Never: the rules of one field (settings-fields.test.ts), the store by itself (settings-store.test.ts) or who may call
// (settings-calls.test.ts).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import '../../../src/runtime/contracts/plugins.ts';
import { createPlugins, startPluginCode } from '../../../src/runtime/plugins/compose.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { register as pluginCalls } from '../../../src/runtime/rpc/handlers/plugins.ts';
import { register as settingsCalls } from '../../../src/runtime/rpc/handlers/plugin-settings.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { createSecurity } from '../../../src/runtime/security/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import type { ToolContext, ToolDef } from '../../../src/runtime/tools/types.ts';
import type { PluginSettings } from '../../../src/shared/api/methods-plugin-settings.ts';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { valuesForPage } from '../../../src/shared/model/plugin-values.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { SettingsPatch } from '../../../src/shared/model/system.ts';
import { TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';
import { until } from './host-helpers.ts';
import { OrderRows } from '../../../src/runtime/plugins/orders/store.ts';
import { of, order } from './order-helpers.ts';
import { KEY, KEY2, NS } from './settings-world.ts';

const SLOW = { timeout: 180_000 };
const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
const flip = (byte: number) => byte ^ 0x5a;

/** What the plugin asks for; each test may change it. */
const ASKS: Record<string, unknown> = { town: 'string: your town', token: 'key: from your account at example.com', note: 'string?: a word for the title' };

/** It notes each start with the town it got, prints whatever it has, and proves a key by its hash. */
const CODE = `import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const hash = (text) => (text === undefined ? 'none' : createHash('sha256').update(String(text)).digest('hex'));
export default (autark) => {
  appendFileSync(path.join(import.meta.dirname, '..', '..', 'starts.txt'), JSON.stringify([autark.settings.town ?? null, hash(autark.settings.token)]) + '\\n');
  console.log(autark.settings);
  console.error('Authorization: Bearer ' + autark.settings.token);
  autark.tool('weather_here', 'The weather in your town.', () => 'Rain in ' + autark.settings.town);
  autark.method('proof', () => ({ town: autark.settings.town, note: autark.settings.note ?? null, token: hash(autark.settings.token) }));
  autark.method('throws', () => { throw new Error('No answer for ' + autark.settings.token); });
  autark.method('say', (old) => { console.log('before it was ' + old); console.log('said last'); throw new Error('It was ' + old + ', now ' + autark.settings.token); });
  autark.method('around', () => ({ env: hash(process.env.TOKEN), all: JSON.stringify([process.env, process.argv, process.execArgv]) }));
  autark.method('keep', (value) => autark.secret.set('refresh', value));
  autark.method('kept', async () => hash(await autark.secret.get('refresh')));
  autark.method('file', () => writeFileSync(path.join(autark.data, 'rain.txt'), 'much'));
};
`;
type Proof = { town: string; note: string | null; token: string };

function app(t: TestContext) {
  const table = s1Table();
  pluginCalls(table);
  settingsCalls(table);
  const fixture = rpcFixture({ table });
  const { services: s, paths, clock } = fixture;
  const { data } = paths;
  const state = { otherPc: false, warned: [] as string[] };
  const note = (message: string, more?: unknown) => { state.warned.push(`${message} ${JSON.stringify(more)}`); };
  const log = { debug: note, info: note, warn: note, error: note };
  const keychain = {
    encrypt: async (text: string) => Uint8Array.from(Buffer.from(text, 'utf8'), flip),
    decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, flip)).toString('utf8'),
  };
  const root = new RootWatcher({ root: data, clock, debounceMs: 40, maxWaitMs: 200 });
  const supervisor = new Supervisor();
  const tools = new Map<string, ToolDef>();
  let binned = 0;
  s.settings.update({ security: securityDefaults('trust') } as SettingsPatch);
  Object.assign(s, {
    log, rootWatcher: root, security: createSecurity(() => s), secrets: new SecretVault({ db: s.db, host: keychain, clock, log } as never),
    host: { ...s.host, trash: async (folder: string) => { renameSync(folder, path.join(paths.temp, `bin-${binned++}`)); } },
    devices: { list: () => (state.otherPc ? [{ kind: 'pc', self: false, status: 'online' }] : []) },
    accounts: { get: () => undefined, update: () => undefined, list: () => [] },
    tools: { register: (tool: ToolDef) => { tools.set(tool.name, tool); }, unregister: (name: string) => { tools.delete(name); } },
  });
  const plugins = createPlugins(s);
  s.plugins = plugins;
  root.start();
  const code = startPluginCode(s, { supervisor, rpc: fixture.server })!;
  t.after(async () => {
    await code.stop();
    plugins.stop();
    root.stop();
    try { fixture.cleanup(); } catch { /* Windows may hold the folder a little longer */ }
  });

  const window = new TestClient(fixture.server, { kind: 'owner', desktop: true, person: true });
  const call = <T = unknown>(method: string, params?: unknown) => window.call<T>(method, params);
  const write = (id: string, asks: Record<string, unknown> | undefined, source = CODE): void => {
    const dir = path.join(data, 'plugins', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ title: id === 'weather' ? 'Weather' : id, ...(asks ? { settings: asks } : {}) }));
    if (!existsSync(path.join(dir, 'plugin.ts')) || readFileSync(path.join(dir, 'plugin.ts'), 'utf8') !== source) writeFileSync(path.join(dir, 'plugin.ts'), source);
  };
  const its = (name: string) => [...tools].find(([full]) => full.endsWith(`.${name}`))?.[1]; // plugin.<folder>.<name>
  const row = async (id = 'weather') => (await call<PluginInfo[]>('plugins.list')).find((plugin) => plugin.id === id);
  return {
    ...fixture, state, tools, call, write, row,
    vault: s.secrets as SecretVault, kv: new KvRepo(s.db),
    fill: (values: Record<string, unknown>, id = 'weather') => call<PluginSettings>('plugins.set', { id, values }),
    form: (id = 'weather') => call<PluginSettings>('plugins.settings', { id }),
    ask: async <T>(name: string, value?: unknown, id = 'weather') => (await call<{ value: T }>('plugins.call', { id, name, input: value ?? null })).value,
    tool: async (name: string): Promise<string> => {
      const output = await its(name)!.run({}, { signal: new AbortController().signal, agent: { id: 'ag_1' }, services: s } as unknown as ToolContext);
      return output.content.map((item) => (item.type === 'text' ? item.text : '')).join('\n');
    },
    /** Each start of the program, with the town and the hash of the key it got. */
    starts: (): Array<[string | null, string]> => {
      try { return readFileSync(path.join(data, 'starts.txt'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as [string | null, string]); } catch { return []; }
    },
    /** It is in the list, and its code was read. */
    appears: (id = 'weather') => until(`${id} is in the list with its code`, async () => (await row(id))?.code !== undefined),
    offered: (is = true) => until(`its tool is ${is ? 'there' : 'gone'}`, () => (its('weather_here') !== undefined) === is).catch(async (error: Error) => { throw new Error(`${error.message}; the row: ${JSON.stringify(await row())}; the log: ${state.warned.join(' | ')}`); }),
  };
}

/** Every file below these folders whose bytes hold one of the words. */
function filesWith(folders: string[], words: string[]): string[] {
  return folders.flatMap((folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }) : []))
    .filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => { const text = readFileSync(file).toString('latin1'); return words.some((word) => text.includes(word)); });
}
/** Every table of the database that holds one of the words in the clear. */
function tablesWith(db: { all<T>(sql: string): T[] }, words: string[]): string[] {
  return db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => name).filter((name) => {
    let rows: unknown[] = [];
    try { rows = db.all(`SELECT * FROM "${name}"`); } catch { return false; /* the inner tables of a search index */ }
    const text = JSON.stringify(rows, (_key, value) => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value as unknown));
    return words.some((word) => text.includes(word));
  });
}

test('the program gets the key, and it turns up nowhere else: no list, answer, error, log, file or table', SLOW, async (t) => {
  const a = app(t);
  a.write('weather', ASKS);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY });
  await a.offered();
  assert.deepEqual(await a.ask<Proof>('proof'), { town: 'Vienna', note: null, token: hash(KEY) }, 'the program really has it');
  await a.ask('keep', KEY2);
  assert.equal(await a.ask('kept'), hash(KEY2), 'and what it keeps by itself');

  const thrown = await a.call('plugins.call', { id: 'weather', name: 'throws', input: null }).then(() => assert.fail('it throws'), (error: unknown) => error as Error);
  assert.match(thrown.message, /No answer for /);
  const { all } = await a.ask<{ all: string }>('around');
  const logs = path.join(a.paths.logs, 'plugins');
  await until('its lines are in the log', () => existsSync(logs) && filesWith([logs], ['Authorization: Bearer ']).length > 0);

  const words = [KEY, KEY2];
  const form = await a.form();
  const seen = {
    'plugins.list': await a.call('plugins.list'), 'plugins.settings': form, 'plugins.state': await a.call('plugins.state', { id: 'weather' }),
    'wf.settings': valuesForPage(form.fields), 'what it threw': { ...thrown, message: thrown.message, stack: thrown.stack },
    'environment and arguments': all, 'the settings of the app': a.services.settings.get(), 'the log of the app': a.state.warned,
  };
  for (const [where, what] of Object.entries(seen)) for (const word of words) assert.ok(!JSON.stringify(what).includes(word), `${where} holds the key`);
  assert.deepEqual(seen['wf.settings'], { town: 'Vienna' });
  assert.deepEqual(filesWith([a.paths.data, a.paths.logs, a.paths.temp], words), []);
  assert.deepEqual(tablesWith(a.services.db, words), []);
  assert.ok(filesWith([a.paths.data, a.paths.logs], ['Vienna']).length && tablesWith(a.services.db, ['Vienna']).length, 'the two searches do find what is there');
});

test('the key it had before a change and a short one stay out of its log and its errors too', SLOW, async (t) => {
  const a = app(t);
  a.write('weather', ASKS);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY });
  await a.offered();
  await a.ask('keep', 'first-refresh');
  await a.ask('keep', 'second-refresh');
  const early = await a.call('plugins.call', { id: 'weather', name: 'say', input: 'first-refresh' }).then(() => assert.fail('it throws'), (error: unknown) => error as Error);
  assert.match(early.message, /^(?!.*first-refresh).*was/, 'it still knows the one it gave away');
  await a.fill({ token: '4711' });
  await until('it runs with the short one', () => a.starts().length === 2);
  const thrown = await a.call('plugins.call', { id: 'weather', name: 'say', input: KEY }).then(() => assert.fail('it throws'), (error: unknown) => error as Error);
  assert.match(thrown.message, /was/);
  const logs = path.join(a.paths.logs, 'plugins');
  await until('its lines are in the log', () => filesWith([logs], ['said last']).length > 0);
  for (const word of [KEY, '4711', 'first-refresh', 'second-refresh']) {
    assert.ok(!thrown.message.includes(word), 'an error holds a key');
    assert.deepEqual(filesWith([logs], [word]), [], 'the log holds a key');
  }
});

test('what is missing holds the code and names the field; saved, it starts, and one change starts it again once', SLOW, async (t) => {
  const a = app(t);
  a.write('weather', ASKS);
  await a.appears();
  await until('the row says what is missing', async () => (await a.row())?.needs?.length === 2);
  assert.deepEqual((await a.row())!.needs, ['your town', 'a key from your account at example.com'], 'an optional one is not among them');
  await assert.rejects(a.ask('proof'), /needs this first: your town, a key from your account at example\.com\. The person fills it in/);
  await a.fill({ token: KEY });
  await assert.rejects(a.ask('proof'), (error: Error) => /your town/.test(error.message) && !/example\.com/.test(error.message));
  assert.equal(a.tools.size, 0);
  assert.deepEqual(a.starts(), [], 'not one line of it ran');

  await a.fill({ town: 'Vienna' });
  await a.offered();
  assert.match(await a.tool('weather_here'), /\nRain in Vienna$/);
  assert.deepEqual((await a.row())!.needs, []);
  assert.deepEqual(a.starts(), [['Vienna', hash(KEY)]]);

  await a.fill({ town: 'Graz', token: KEY2, note: 'umbrella' });
  await until('it runs with the new values', () => a.starts().length === 2);
  assert.deepEqual(await a.ask<Proof>('proof'), { town: 'Graz', note: 'umbrella', token: hash(KEY2) });
  await a.fill({ town: 'Graz' });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(a.starts(), [['Vienna', hash(KEY)], ['Graz', hash(KEY2)]], 'three values at once are one start, the same value is none');

  await a.fill({ town: null });
  await a.offered(false);
  await assert.rejects(a.ask('proof'), /your town/);
  assert.equal(a.starts().length, 2);
});

test('an update that asks for the key as plain text gets nothing and shows nothing', SLOW, async (t) => {
  const a = app(t);
  a.write('weather', ASKS);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY });
  await a.offered();
  a.write('weather', { ...ASKS, token: 'string: your name' });
  await until('the new field is missing', async () => (await a.row())?.needs?.includes('your name') === true);
  const form = await a.form();
  assert.deepEqual(form.fields.find(({ name }) => name === 'token'), { name: 'token', type: 'string', label: 'your name', optional: false, set: false });
  assert.ok(!JSON.stringify([form, valuesForPage(form.fields), await a.row()]).includes(KEY));
  await assert.rejects(a.ask('proof'), /your name/);
  assert.deepEqual(new Set(a.starts().map(([, token]) => token)), new Set([hash(KEY)]), 'no start with anything in its place');

  a.write('weather', { ...ASKS, token: 'string?: your name' });
  await a.offered();
  assert.equal((await a.ask<Proof>('proof')).token, 'none', 'optional now: it runs, without it');
});

test('Remove takes the values, the folder of its data and the keys made for it; a picked entry stays, and the next plugin of that name starts with nothing', SLOW, async (t) => {
  const a = app(t);
  const picked = (await a.vault.save({ label: 'My account', kind: 'api_key', value: KEY2 })).id;
  const asks = { ...ASKS, second: 'key: another account' };
  a.write('weather', asks);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY, second: `secret://${picked}` });
  await a.offered();
  await a.ask('keep', 'refresh-0123456789abcdef');
  await a.ask('file');
  const data = path.join(a.paths.data, 'plugin-data', 'weather');
  assert.ok(existsSync(path.join(data, 'rain.txt')));
  assert.equal(a.vault.list().length, 3);

  assert.deepEqual(await a.call('plugins.remove', { id: 'weather' }), { ok: true }, 'nothing to say: all of it went');
  assert.equal(a.kv.get(NS, 'weather'), undefined);
  assert.equal(existsSync(data), false);
  assert.deepEqual(a.vault.list().map(({ id }) => id), [picked]);

  rmSync(path.join(a.paths.data, 'starts.txt'));
  a.write('weather', asks);
  await a.appears();
  const form = await a.form();
  assert.deepEqual(form.fields.map(({ set, from }) => [set, from]), Array.from({ length: 4 }, () => [false, undefined]));
  assert.equal(form.needs.length, 3);
  await assert.rejects(a.ask('proof'), /your town/);
  assert.deepEqual(a.starts(), []);
});

test('an order for future PCs keeps a form key, even before a second PC is linked', SLOW, async (t) => {
  const a = app(t);
  a.write('weather', ASKS);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY });
  await a.offered();
  const [entry] = a.vault.list();
  new OrderRows(a.services.db).place(order(of('human'), 'human', { plugin: 'ada.weather' }), Date.now());
  assert.deepEqual(await a.call('plugins.remove', { id: 'weather' }), { ok: true, kept: [entry!.label] });
  assert.equal(a.kv.get(NS, 'weather'), undefined);
  assert.deepEqual(a.vault.list().map(({ id }) => id), [entry!.id]);
});

test('with another PC linked, Remove keeps the keys made here and says which; the same folder name does not get them by itself', SLOW, async (t) => {
  const a = app(t);
  a.state.otherPc = true;
  a.write('weather', ASKS);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY });
  await a.offered();
  const [entry] = a.vault.list();
  assert.deepEqual(await a.call('plugins.remove', { id: 'weather' }), { ok: true, kept: [entry!.label] });
  assert.equal(a.kv.get(NS, 'weather'), undefined);
  assert.deepEqual(a.vault.list().map(({ id }) => id), [entry!.id]);

  rmSync(path.join(a.paths.data, 'starts.txt'));
  a.write('weather', { token: 'key?: from your account at example.com' });
  await a.offered();
  assert.equal((await a.ask<Proof>('proof')).token, 'none');
  const [field] = (await a.form()).fields;
  assert.deepEqual([field!.set, field!.from?.map(({ id }) => id)], [false, [entry!.id]], 'offered to the person, not given');
});

test('a folder that an update of the store could not put back yet keeps its values and keys; a deleted one loses them after a minute', SLOW, async (t) => {
  const a = app(t);
  a.write('weather', ASKS);
  await a.appears();
  await a.fill({ town: 'Vienna', token: KEY });
  await a.offered();
  const pause = (paused: string[]) => { a.services.settings.update({ plugins: { paused } } as SettingsPatch); };
  const twoMinutes = async () => {
    a.services.pluginSettings!.look();
    a.clock.advance(120_000);
    a.services.pluginSettings!.look();
    await new Promise((done) => setTimeout(done, 100)); // what goes, goes behind a lock
  };
  const plugins = path.join(a.paths.data, 'plugins');
  const [place, away] = [path.join(plugins, 'weather'), '.replaced-0123456789ab'];

  // As store/swap.ts leaves it when something holds the old folder: beside its place, with a note.
  pause(['weather']); // its process works in the folder
  await a.offered(false);
  mkdirSync(path.join(plugins, away));
  await until('nothing holds the folder', () => { try { renameSync(place, path.join(plugins, away, 'weather')); return true; } catch { return false; } });
  a.kv.set('plugin-store', 'swap:0123456789ab', { ino: 'none', record: { id: 'ada.weather' }, name: 'weather', away }, 1);
  await twoMinutes();
  assert.ok(a.kv.get(NS, 'weather'), 'what the person filled in is still there');
  assert.equal(a.vault.list().length, 1, 'and so is the key');

  renameSync(path.join(plugins, away, 'weather'), place);
  a.kv.delete('plugin-store', 'swap:0123456789ab');
  await a.appears();
  pause([]);
  await a.offered();
  assert.deepEqual(await a.ask<Proof>('proof'), { town: 'Vienna', note: null, token: hash(KEY) }, 'back in its place it runs as before');

  pause(['weather']);
  await a.offered(false);
  await until('the folder is deleted', () => { try { rmSync(place, { recursive: true }); return true; } catch { return !existsSync(place); } });
  await twoMinutes();
  await until('its values are gone', () => a.kv.get(NS, 'weather') === undefined);
  assert.deepEqual(a.vault.list(), []);
});
