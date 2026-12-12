// Find browser passwords (owner 09.12.2026; design 09.12.2026): the direct read of a Chromium Login Data (Linux, Mac),
// the scan of browsers and profiles, the temp copy, the import through the one path and the RPC gate. Every fixture is built here,
// in a temp folder – a tiny SQLite Login Data with v10/v11 rows under fixed test keys, a Local State with two profiles –;
// nothing is checked in and nothing outside the temp folder is read (the real home is never looked at).
// Owns: these assertions only. Never: a real browser, keyring or file outside the temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { browserTmpDir, clearBrowserTmp, withCopy } from '../../../src/runtime/secrets/browser-copy.ts';
import { decryptValue, deriveKey, PEANUTS, type KeyLookup } from '../../../src/runtime/secrets/browser-keys.ts';
import { readChromium } from '../../../src/runtime/secrets/browser-read.ts';
import { scanBrowsers } from '../../../src/runtime/secrets/browser-scan.ts';
import { listBrowserSources, readSource, LOCKED_REASON } from '../../../src/runtime/secrets/browser-import.ts';
import { importParsed } from '../../../src/runtime/secrets/import.ts';
import { secretTools } from '../../../src/runtime/tools/builtin/secrets.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { registerBrowserImport } from '../../../src/runtime/rpc/handlers/browser-import.ts';
import { importLine } from '../../../src/ui/settings/secret-groups.ts';
import { exportAddress } from '../../../src/shared/model/browser-export.ts';

const KEY = deriveKey('test-keyring-password', 'linux'); // v11
const PEANUT_KEY = deriveKey(PEANUTS, 'linux'); // v10
const keys: KeyLookup = async (_browser, prefix) => (prefix === 'v10' ? PEANUT_KEY : KEY);

function lock(plain: string, key: Buffer, prefix = 'v10'): Buffer {
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
  return Buffer.concat([Buffer.from(prefix), cipher.update(plain, 'utf8'), cipher.final()]);
}

interface Row { origin: string; user: string; password?: Buffer; blacklisted?: number }

/** A Chromium Login Data (the columns this import reads) with `rows`. */
function loginData(file: string, rows: Row[]): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE logins (origin_url VARCHAR NOT NULL, signon_realm VARCHAR NOT NULL, username_value VARCHAR, password_value BLOB, blacklisted_by_user INTEGER NOT NULL)');
  const insert = db.prepare('INSERT INTO logins VALUES (?, ?, ?, ?, ?)');
  for (const row of rows) insert.run(row.origin, `${row.origin}/`, row.user, row.password ?? Buffer.alloc(0), row.blacklisted ?? 0);
  db.close();
}

/** A temp home with a Chrome of two profiles on Linux (the second profile's name is "Work"). */
function chromeHome(): { home: string; tmp: string; done: () => void } {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-browsers-'));
  const home = path.join(base, 'home');
  const tmp = path.join(base, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const chrome = path.join(home, '.config', 'google-chrome');
  mkdirSync(chrome, { recursive: true });
  writeFileSync(path.join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1' }, 'Profile 1': { name: 'Work' } } } }));
  loginData(path.join(chrome, 'Default', 'Login Data'), [
    { origin: 'https://example.test', user: 'probe-user', password: lock('probe-pass-1', PEANUT_KEY) },
    { origin: 'https://münchen-bäckerei.example.test', user: 'bäcker-ü', password: lock('päss-wörd-2', KEY, 'v11') }, // non-ASCII site and name
    { origin: 'https://passkey.example.test', user: 'only-a-passkey' }, // no password (passkey-only)
    { origin: 'https://never.example.test', user: '', blacklisted: 1 }, // "never save for this site"
  ]);
  loginData(path.join(chrome, 'Profile 1', 'Login Data'), [{ origin: 'https://work.example.test', user: 'probe-work', password: lock('probe-pass-3', PEANUT_KEY) }]);
  return { home, tmp, done: () => rmSync(base, { recursive: true, force: true }) };
}

function vault() {
  const db = new Db(':memory:');
  migrate(db);
  const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a), decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8') };
  return new SecretVault({ db, host, clock: new ManualClock() });
}

test('scan: every Chromium profile of Local State is its own direct source, named by what the person called it; Firefox and Windows are guided', () => {
  const t = chromeHome();
  try {
    const found = scanBrowsers({ home: t.home, platform: 'linux' });
    assert.deepEqual(found.map((s) => [s.id, s.label, s.method]), [['chrome:Default', 'Chrome (Person 1)', 'direct'], ['chrome:Profile_1', 'Chrome (Work)', 'direct']]);
    mkdirSync(path.join(t.home, '.mozilla', 'firefox'), { recursive: true });
    writeFileSync(path.join(t.home, '.mozilla', 'firefox', 'profiles.ini'), '[Profile0]\nPath=x\n');
    const withFirefox = scanBrowsers({ home: t.home, platform: 'linux' });
    assert.deepEqual(withFirefox.at(-1), { id: 'firefox', browser: 'firefox', label: 'Firefox', method: 'guided', page: exportAddress('firefox'), dirs: [path.join(t.home, '.mozilla', 'firefox'), path.join(t.home, '.mozilla', 'firefox', 'Profiles')] });
    // Windows: the same kind of folder names the browser, but nothing is read directly there
    const win = path.join(t.home, 'AppData', 'Local');
    mkdirSync(path.join(win, 'Microsoft', 'Edge', 'User Data'), { recursive: true });
    const windows = scanBrowsers({ home: t.home, platform: 'win32', env: { LOCALAPPDATA: win } });
    assert.deepEqual(windows.map((s) => [s.id, s.method, s.page]), [['edge', 'guided', 'edge://settings/autofill/passwords']]);
    assert.ok(!windows.some((s) => 'loginData' in s));
  } finally { t.done(); }
});

test('listing counts the logins of each profile without a key; no file path leaves the runtime and no copy stays', async () => {
  const t = chromeHome();
  try {
    const tmp = path.join(t.tmp, 'copies');
    const listed = await listBrowserSources({ home: t.home, platform: 'linux', tmp, keys: async () => { throw new Error('a list needs no key'); } });
    assert.deepEqual(listed.map((s) => [s.label, s.logins]), [['Chrome (Person 1)', 2], ['Chrome (Work)', 1]], 'rows with a password only: no passkey-only row, no "never save" row');
    assert.ok(listed.every((s) => !('loginData' in s) && !('dirs' in s)), 'no file path leaves the runtime');
    assert.deepEqual(readdirSync(tmp), [], 'every copy is gone');
    // a file that cannot be opened (Windows Chrome keeps its own locked) has no count: the list says "export needed"
    writeFileSync(path.join(t.home, '.config', 'google-chrome', 'Default', 'Login Data'), 'not a database');
    const broken = await listBrowserSources({ home: t.home, platform: 'linux', tmp });
    assert.deepEqual(broken.map((s) => [s.label, s.logins]), [['Chrome (Person 1)', undefined], ['Chrome (Work)', 1]]);
  } finally { t.done(); }
});

test('listing counts a guided browser too: Windows Chrome rows and Firefox logins.json entries, "export needed" when it cannot', async () => {
  const t = chromeHome();
  try {
    const local = path.join(t.home, 'AppData', 'Local');
    loginData(path.join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Login Data'), [{ origin: 'https://win.example.test', user: 'a', password: lock('x', KEY) }, { origin: 'https://win2.example.test', user: 'b', password: lock('y', KEY) }]);
    mkdirSync(path.join(local, 'Microsoft', 'Edge', 'User Data', 'Default'), { recursive: true });
    writeFileSync(path.join(local, 'Microsoft', 'Edge', 'User Data', 'Default', 'Login Data'), 'locked');
    const roaming = path.join(t.home, 'AppData', 'Roaming');
    mkdirSync(path.join(roaming, 'Mozilla', 'Firefox', 'Profiles', 'abc.default'), { recursive: true });
    writeFileSync(path.join(roaming, 'Mozilla', 'Firefox', 'profiles.ini'), '[Profile0]\nPath=x\n');
    writeFileSync(path.join(roaming, 'Mozilla', 'Firefox', 'Profiles', 'abc.default', 'logins.json'), JSON.stringify({ logins: [{ id: 1 }, { id: 2 }, { id: 3 }] }));
    const listed = await listBrowserSources({ home: t.home, platform: 'win32', env: { LOCALAPPDATA: local, APPDATA: roaming }, tmp: path.join(t.tmp, 'copies') });
    assert.deepEqual(listed.map((s) => [s.id, s.logins]), [['chrome', 2], ['edge', undefined], ['firefox', 3]]);
  } finally { t.done(); }
});

test('reading: v10 and v11 rows come back as ImportedLogin; empty-password, passkey-only and "never" rows are skipped; non-ASCII names stay intact', async () => {
  const t = chromeHome();
  try {
    const [def] = scanBrowsers({ home: t.home, platform: 'linux' });
    const parsed = await readSource({ home: t.home, platform: 'linux', tmp: t.tmp, keys }, def);
    assert.equal(parsed.format, 'Chrome (Person 1)');
    assert.deepEqual(parsed.items, [
      { type: 'login', password: 'probe-pass-1', name: 'example.test', url: 'https://example.test', username: 'probe-user' },
      { type: 'login', password: 'päss-wörd-2', name: 'münchen-bäckerei.example.test', url: 'https://xn--mnchen-bckerei-dib09a.example.test', username: 'bäcker-ü' },
    ]);
    assert.equal(parsed.skipped, 0);
    assert.deepEqual(readdirSync(t.tmp), [], 'the copy is deleted');
  } finally { t.done(); }
});

test('the keyring is asked only when a row needs it: v10 rows alone never touch it', async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-lazy-'));
  try {
    const file = path.join(base, 'Login Data');
    loginData(file, [{ origin: 'https://example.test', user: 'probe-user', password: lock('probe-pass-5', PEANUT_KEY) }]);
    const asked: string[] = [];
    const read = await readChromium(file, 'chrome', async (_browser, prefix) => { asked.push(prefix); return prefix === 'v10' ? PEANUT_KEY : undefined; }, base);
    assert.deepEqual([read.logins.length, read.locked, asked], [1, 0, ['v10']]);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('the direct read takes every login: more than 10,000 are not cut', async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-many-'));
  try {
    const file = path.join(base, 'Login Data');
    const password = lock('probe-pass-6', PEANUT_KEY);
    loginData(file, Array.from({ length: 10_001 }, (_, at) => ({ origin: 'https://example.test', user: `u${at}`, password })));
    assert.equal((await readChromium(file, 'chrome', keys, base)).logins.length, 10_001);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a Login Data that cannot be unlocked is said, not skipped silently', async () => {
  const t = chromeHome();
  try {
    const [def] = scanBrowsers({ home: t.home, platform: 'linux' });
    const noKeyring: KeyLookup = async (_browser, prefix) => (prefix === 'v10' ? PEANUT_KEY : undefined); // the keyring has no key for the v11 row
    const parsed = await readSource({ home: t.home, platform: 'linux', tmp: t.tmp, keys: noKeyring }, def);
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.skipped, 1);
    assert.deepEqual(parsed.skippedEntries, [{ name: 'Chrome (Person 1)', reason: LOCKED_REASON('Chrome') }]);
    assert.equal(LOCKED_REASON('Chrome'), "Found Chrome logins but couldn't unlock them – the keyring on this PC may differ from where Chrome saved them");
    assert.equal(decryptValue(lock('x-value', KEY, 'v11'), { v11: deriveKey('another', 'linux') }), undefined, 'a wrong key opens nothing');
    assert.equal(decryptValue(lock('x-value', KEY, 'v11'), { v11: KEY }), 'x-value');
  } finally { t.done(); }
});

test('the temp copy is deleted when the read throws, and when the file is not a database', async () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-copy-'));
  try {
    const original = path.join(base, 'Login Data');
    writeFileSync(original, 'this is not a database');
    const tmp = path.join(base, 'tmp');
    mkdirSync(tmp);
    await assert.rejects(withCopy(original, (copy) => { assert.ok(existsSync(copy)); throw new Error('boom'); }, tmp), /boom/);
    assert.deepEqual(readdirSync(tmp), []);
    await assert.rejects(readChromium(original, 'chrome', keys, tmp));
    assert.deepEqual(readdirSync(tmp), []);
    assert.equal(readFileSync(original, 'utf8'), 'this is not a database', 'the original is only read');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('the browser rows go through the one import path: stored once, a second take finds them already stored, no CSV in between', async () => {
  const t = chromeHome();
  try {
    const v = vault();
    const env = { home: t.home, platform: 'linux' as const, tmp: t.tmp, keys };
    const [def, work] = scanBrowsers(env);
    const first = await importParsed(v, await readSource(env, def), { now: Date.parse('2026-12-09T12:00:00Z') });
    assert.deepEqual([first.format, first.added, first.unchanged, first.failed], ['Chrome (Person 1)', 2, 0, 0]);
    assert.equal(first.tag, 'imported from Chrome (Person 1) 2026-12-09');
    assert.ok(v.groups().some((g) => g.source === 'example.test'), 'the login landed under its site');
    const again = await importParsed(v, await readSource(env, def), { now: Date.parse('2026-12-09T12:05:00Z') });
    assert.deepEqual([again.added, again.unchanged], [0, 2]);
    const second = await importParsed(v, await readSource(env, work), { now: Date.parse('2026-12-09T12:06:00Z') });
    assert.equal(second.added, 1);
    assert.doesNotMatch(importLine(first, 'browser'), /export file/, 'a direct read has no file to delete');
    assert.match(importLine(first), /export file can go/, 'a chosen CSV still says it');
    assert.doesNotMatch(importLine(first, 'browser'), /export file/, 'the guided export says its own line about its file');
  } finally { t.done(); }
});

test('the browser RPCs are the person\'s own: person, secure – and no agent tool exists for them', () => {
  const table = new HandlerTable();
  registerBrowserImport(table, () => ({ home: '/nowhere', platform: 'linux' }));
  for (const method of ['secrets.browserSources', 'secrets.browserImport', 'secrets.browserExport', 'secrets.browserCancel', 'secrets.browserDeleteLeft']) {
    assert.equal(table.needOf(method), 'person', method);
    assert.equal(table.get(method)?.rule.secure, true, `${method} is secure`);
    assert.ok(!secretTools.some((tool) => tool.name === method), `${method} is no agent tool`);
  }
  assert.ok(!secretTools.some((tool) => tool.name.startsWith('secrets.browser')));
  const facts = readFileSync(path.join(import.meta.dirname, '..', 'tools', 'tool-facts.table.json'), 'utf8');
  assert.ok(!facts.includes('secrets.browser'), 'not in the agent tool table');
});

test('an agent\'s call is refused in Trust AI and in Secure mode, a runtime.json token too – the person\'s own call runs', async () => {
  const table = new HandlerTable();
  registerBrowserImport(table, () => ({ home: '/nowhere', platform: 'linux', tmp: '/nowhere/tmp' }));
  const call = (method: string, params: unknown, scope: object, mode: string) => Promise.resolve().then(() => table.get(method)!.handler(params as never, {
    scope, services: { security: { current: () => ({ mode }), gate: async () => ({ ok: true }), check: () => 'open' }, settings: { get: () => ({ profile: { name: 'Ada' } }) } }, signal: new AbortController().signal,
  } as never));
  const methods: Array<[string, unknown]> = [['secrets.browserSources', undefined], ['secrets.browserImport', { ids: [] }], ['secrets.browserExport', { id: 'firefox' }], ['secrets.browserCancel', undefined], ['secrets.browserDeleteLeft', undefined]];
  for (const mode of ['trust', 'secure']) {
    for (const [method, params] of methods) {
      await assert.rejects(call(method, params, { kind: 'owner', agentId: 'ag_1' }, mode), /own step/, `${method}, an agent, ${mode}`);
      await assert.rejects(call(method, params, { kind: 'owner' }, mode), /own step/, `${method}, no name, ${mode}`);
    }
    assert.deepEqual(await call('secrets.browserSources', undefined, { kind: 'owner', person: true }, mode), []);
  }
});

/** The browser RPCs over a vault, with the Manager's review task and wake caught. */
function rpcRig(env: { home: string; tmp?: string }, temp?: string) {
  const v = vault();
  const tasks: Array<{ notes: string; plan: string[] }> = [];
  const table = new HandlerTable();
  registerBrowserImport(table, () => ({ platform: 'linux' as const, keys, ...env }));
  const services = {
    secrets: v, clock: new ManualClock(), paths: temp ? { temp } : undefined,
    org: { list: () => [{ id: 'ag_m', name: 'Manager', template: 'manager', createdAt: 1 }] },
    tasks: { create: (input: { notes: string; plan: string[] }) => { tasks.push(input); return { id: 'task_1' }; } },
    wakes: { wake: () => undefined },
  };
  const ctx = { scope: { kind: 'owner', person: true }, services, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
  const call = (method: string, params: unknown) => Promise.resolve(table.get(method)!.handler(params as never, ctx)) as Promise<any>;
  return { v, tasks, call, catalog: () => JSON.stringify([v.list(), v.groups()]) };
}

test('a browser login is stored under its host only: no path or query reaches the catalog or the review task', async () => {
  const t = chromeHome();
  try {
    const db = new DatabaseSync(path.join(t.home, '.config', 'google-chrome', 'Default', 'Login Data'));
    db.exec('DELETE FROM logins');
    db.prepare('INSERT INTO logins VALUES (?, ?, ?, ?, ?)').run('https://www.shop.example.test/reset/tok-SECRET-1?session=tok-SECRET-2', 'https://www.shop.example.test/', 'probe-user', lock('probe-pass-6', PEANUT_KEY), 0);
    db.close();
    const rig = rpcRig({ home: t.home, tmp: t.tmp });
    await rig.call('secrets.browserImport', { ids: ['chrome:Default'] });
    assert.equal(rig.v.groups()[0]!.label, 'www.shop.example.test');
    assert.doesNotMatch(rig.catalog() + JSON.stringify(rig.tasks), /tok-SECRET|\/reset|session=/);
  } finally { t.done(); }
});

test('a browser\'s titles, paths, tags and folders are dropped on the way in; a file the person chose keeps them', async () => {
  const items = () => ({ format: 'Chrome', skipped: 0, skippedEntries: [], items: [
    { type: 'login' as const, name: 'Reset token-SECRET-title', url: 'https://example.test:8443/invite/tok-SECRET-3', username: 'probe-user', password: 'probe-pass-7', tags: ['tag-SECRET'], folder: 'folder-SECRET' },
    { type: 'login' as const, url: 'android app com.example.app', password: 'probe-pass-8' },
    { type: 'value' as const, name: 'a key SECRET', value: 'k-1', kind: 'api_key' as const },
  ] });
  const mine = vault();
  const done = await importParsed(mine, items(), { now: 0, fromBrowser: true });
  assert.deepEqual([done.added, done.keys, done.skipped], [2, 0, 1], 'a browser holds logins only');
  assert.deepEqual(mine.groups().map((g) => g.label).sort(), ['android app com.example.app', 'example.test:8443']);
  assert.doesNotMatch(JSON.stringify([mine.list(), mine.groups()]), /SECRET|\/invite/);
  const file = vault();
  await importParsed(file, items(), { now: 0 });
  assert.match(JSON.stringify(file.groups()), /Reset token-SECRET-title/, 'a chosen file keeps its own names');
});

test('no sign-in check unless the person opts in: the review task only names and describes', async () => {
  for (const check of [undefined, false, true]) {
    const t = chromeHome();
    try {
      const rig = rpcRig({ home: t.home, tmp: t.tmp });
      await rig.v.saveGroup({ id: 'old', label: 'example.test', kind: 'login', source: 'example.test', fields: [{ field: 'username', kind: 'text', value: 'probe-user' }, { field: 'password', kind: 'password', value: 'another' }] });
      await rig.call('secrets.browserImport', { ids: ['chrome:Default'], ...(check === undefined ? {} : { check }) });
      const [task] = rig.tasks;
      assert.equal(task!.plan.includes('Check the logins the team will use'), check === true, `check: ${check}`);
      if (check === true) assert.match(task!.notes, /one sign-in per site/);
      else {
        assert.match(task!.notes, /I do not sign in anywhere with these logins/);
        assert.match(task!.notes, /without trying either/);
        assert.doesNotMatch(task!.notes, /one sign-in per site|which one works/);
      }
    } finally { t.done(); }
  }
});

test('the copies – the count\'s and the import\'s – live in the one tmp folder of the app, and what a crash left there is emptied at start and on quit', async () => {
  const t = chromeHome();
  try {
    const temp = path.join(t.home, '..', 'data-tmp');
    const dir = browserTmpDir(temp);
    const rig = rpcRig({ home: t.home }, temp);
    assert.equal(existsSync(dir), false, 'nothing is copied before the panel opens');
    assert.ok((await rig.call('secrets.browserSources', undefined) as Array<{ logins?: number }>).some((one) => one.logins), 'the list counts');
    assert.deepEqual(readdirSync(dir), [], 'the count copied the Login Data here (the folder exists) and deleted the copy again');
    mkdirSync(path.join(dir, 'copy-count'), { recursive: true }); // a crash between the count's copy and its delete
    writeFileSync(path.join(dir, 'copy-count', 'copy.sqlite'), 'left by a crash');
    clearBrowserTmp(temp); // what the start does (runtime/main.ts)
    assert.equal(existsSync(dir), false, 'a copy a crash left from a count is gone after the start');
    await rig.call('secrets.browserImport', { ids: ['chrome:Default'] });
    assert.deepEqual(readdirSync(dir), [], 'copied there and deleted again');
    mkdirSync(path.join(dir, 'copy-left'), { recursive: true });
    writeFileSync(path.join(dir, 'copy-left', 'copy.sqlite'), 'left by a crash');
    writeFileSync(path.join(temp, 'other'), 'not ours');
    clearBrowserTmp(temp);
    assert.equal(existsSync(dir), false);
    assert.ok(existsSync(path.join(temp, 'other')));
    clearBrowserTmp(temp); // nothing there: fine
    const main = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'runtime', 'main.ts'), 'utf8');
    assert.equal(main.match(/clearBrowserTmp\(paths\.temp\)/g)?.length, 2, 'at start and in shutdown');
  } finally { t.done(); }
});

test('two imports at the same time never write one id: the second takes another one, nothing is overwritten', async () => {
  const v = vault();
  const parsed = (password: string) => ({ format: 'Chrome', skipped: 0, skippedEntries: [], items: [{ type: 'login' as const, url: 'https://example.test', username: 'probe-user', password }] });
  const [a, b] = await Promise.all([importParsed(v, parsed('probe-pass-a'), { now: 0 }), importParsed(v, parsed('probe-pass-b'), { now: 0 })]);
  assert.deepEqual([a.added, b.added, a.failed, b.failed], [1, 1, 0, 0]);
  assert.equal(v.groups().length, 2, 'both logins are there');
  const keyOf = (value: string) => ({ format: 'Env', skipped: 0, skippedEntries: [], items: [{ type: 'value' as const, name: 'API_KEY', value, kind: 'api_key' as const }] });
  const [c, d] = await Promise.all([importParsed(v, keyOf('key-one'), { now: 0 }), importParsed(v, keyOf('key-two'), { now: 0 })]);
  assert.deepEqual([c.keys, d.keys], [1, 1]);
  assert.equal(v.list().filter((s) => s.label === 'API_KEY').length, 2);
});

test('secrets.browserImport: reads the ticked direct sources only, one summary each, and refuses an id this PC does not have', async () => {
  const t = chromeHome();
  try {
    const v = vault();
    const table = new HandlerTable();
    registerBrowserImport(table, () => ({ home: t.home, platform: 'linux', tmp: t.tmp, keys }));
    const ctx = { scope: { kind: 'owner', person: true }, services: { secrets: v, clock: new ManualClock(), org: { list: () => [] } }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
    const call = (method: string, params: unknown) => Promise.resolve(table.get(method)!.handler(params as never, ctx)) as Promise<any>;
    const listed = await call('secrets.browserSources', undefined);
    assert.deepEqual(listed.map((s: { label: string }) => s.label), ['Chrome (Person 1)', 'Chrome (Work)']);
    const done = await call('secrets.browserImport', { ids: ['chrome:Profile_1'] });
    assert.deepEqual(done.results.map((r: { format: string; added: number }) => [r.format, r.added]), [['Chrome (Work)', 1]]);
    assert.equal(v.groups().length, 1, 'the other profile was not touched');
    await assert.rejects(call('secrets.browserImport', { ids: ['chrome:Profile_9'] }), /ids of browsers/);
    assert.ok(!JSON.stringify(done).includes('probe-pass'), 'no value in the answer');
  } finally { t.done(); }
});
