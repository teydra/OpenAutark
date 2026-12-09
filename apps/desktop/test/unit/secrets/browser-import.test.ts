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
import { withCopy } from '../../../src/runtime/secrets/browser-copy.ts';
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
    assert.deepEqual(withFirefox.at(-1), { id: 'firefox', browser: 'firefox', label: 'Firefox', method: 'guided', page: exportAddress('firefox') });
    // Windows: the same kind of folder names the browser, but nothing is read directly there
    const win = path.join(t.home, 'AppData', 'Local');
    mkdirSync(path.join(win, 'Microsoft', 'Edge', 'User Data'), { recursive: true });
    const windows = scanBrowsers({ home: t.home, platform: 'win32', env: { LOCALAPPDATA: win } });
    assert.deepEqual(windows.map((s) => [s.id, s.method, s.page]), [['edge', 'guided', 'edge://wallet/passwords']]);
    assert.ok(!windows.some((s) => 'loginData' in s));
  } finally { t.done(); }
});

test('listing counts logins without any key and leaves no copy behind', async () => {
  const t = chromeHome();
  try {
    const listed = await listBrowserSources({ home: t.home, platform: 'linux', tmp: t.tmp, keys: async () => { throw new Error('a count needs no key'); } });
    assert.deepEqual(listed.map((s) => [s.label, s.logins]), [['Chrome (Person 1)', 2], ['Chrome (Work)', 1]]);
    assert.ok(listed.every((s) => !('loginData' in s)), 'no file path leaves the runtime');
    assert.deepEqual(readdirSync(t.tmp), []);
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
    assert.match(importLine(first, 'exported'), /Imported – the exported file is deleted\./);
  } finally { t.done(); }
});

test('the browser RPCs are the person\'s own: person-secure, secure – and no agent tool exists for them', () => {
  const table = new HandlerTable();
  registerBrowserImport(table, () => ({ home: '/nowhere', platform: 'linux' }));
  for (const method of ['secrets.browserSources', 'secrets.browserImport', 'secrets.browserExport', 'secrets.browserCancel']) {
    assert.equal(table.needOf(method), 'person-secure', method);
    assert.equal(table.get(method)?.rule.secure, true, `${method} is secure`);
    assert.ok(!secretTools.some((tool) => tool.name === method), `${method} is no agent tool`);
  }
  assert.ok(!secretTools.some((tool) => tool.name.startsWith('secrets.browser')));
  const facts = readFileSync(path.join(import.meta.dirname, '..', 'tools', 'tool-facts.table.json'), 'utf8');
  assert.ok(!facts.includes('secrets.browser'), 'not in the agent tool table');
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
