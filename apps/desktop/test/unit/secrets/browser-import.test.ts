// Browser passwords as an app feature (owner 15.12.2026, CEO: "it should come back as a normal app feature, as simple
// as technically possible"): finding browsers and their profiles (browser-scan), counting their logins without
// decrypting (browser-count), the Linux/Mac/Windows keys and the two decrypt schemes (browser-keys), reading a
// profile's logins into the one import shape (browser-read, browser-import), and the two RPCs that wire it to the
// catalog (rpc/handlers/security.ts secrets.browserSources/secrets.browserImport) – declared `person` (never an
// agent's own `wf`, in any mode) and Trust-gated on top.
// Every fixture below is invented: a Login Data of our own making, never the real one on this PC. The Windows key test
// wraps and unwraps a made-up 32-byte key with this PC's own DPAPI (the same call the app makes for a real key) –
// never a real browser's key or a real password.
// Owns: these assertions only. Never: a real Login Data, a real browser key or a real decrypted value.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { importParsed } from '../../../src/runtime/secrets/import.ts';
import { chromiumRows, countLogins } from '../../../src/runtime/secrets/browser-count.ts';
import { decryptValue, deriveKey, prefixOf, systemKeys, PEANUTS } from '../../../src/runtime/secrets/browser-keys.ts';
import { readChromium } from '../../../src/runtime/secrets/browser-read.ts';
import { APP_BOUND_REASON, findSource, LOCKED_REASON, listBrowserSources, readSource } from '../../../src/runtime/secrets/browser-import.ts';
import { profilesOf, publicSource, scanBrowsers } from '../../../src/runtime/secrets/browser-scan.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/security.ts';
import { declaredNeed } from '../security/declared.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const IV16 = Buffer.alloc(16, 0x20);

/** A Chromium "POSIX" value (Linux v10/v11, Mac v10): AES-128-CBC, IV of 16 spaces, 3-byte prefix. */
function posixValue(prefix: 'v10' | 'v11', plain: string, key: Buffer): Buffer {
  const cipher = createCipheriv('aes-128-cbc', key, IV16);
  return Buffer.concat([Buffer.from(prefix, 'latin1'), cipher.update(plain, 'utf8'), cipher.final()]);
}

/** A Chromium Windows v10 value: AES-256-GCM, a random 12-byte IV right after the prefix, then a 16-byte tag. */
function windowsValue(plain: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from('v10', 'latin1'), iv, body, cipher.getAuthTag()]);
}

/** A row Chrome's own app-bound encryption locks: nobody here has the key, by design. */
const v20Value = () => Buffer.concat([Buffer.from('v20', 'latin1'), randomBytes(40)]);

/** A fresh Login Data with a `logins` table, built directly (never copied from a real browser). */
function fakeLoginData(file: string, rows: Array<{ origin?: string; user?: string; password: Buffer; blacklisted?: boolean }>): void {
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE logins (origin_url TEXT, signon_realm TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER NOT NULL DEFAULT 0)');
    const insert = db.prepare('INSERT INTO logins (origin_url, signon_realm, username_value, password_value, blacklisted_by_user) VALUES (?, ?, ?, ?, ?)');
    for (const row of rows) insert.run(row.origin ?? null, row.origin ?? null, row.user ?? null, row.password, row.blacklisted ? 1 : 0);
  } finally { db.close(); }
}

function withTmp<T>(run: (tmp: string) => Promise<T> | T): Promise<T> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-browserpw-'));
  return Promise.resolve(run(tmp)).finally(() => rmSync(tmp, { recursive: true, force: true }));
}

// ---------------------------------------------------------------- browser-keys

test('decryptValue: the POSIX scheme (Linux peanuts, Mac keychain) round-trips; a wrong key or v20 never opens', () => {
  const key = deriveKey(PEANUTS, 'linux');
  const value = posixValue('v10', 'hunter2', key);
  assert.equal(decryptValue(value, { v10: key }, 'linux'), 'hunter2');
  assert.equal(decryptValue(value, { v10: deriveKey('other', 'linux') }, 'linux'), undefined, 'the wrong key never throws, just stays locked');
  assert.equal(decryptValue(value, {}, 'linux'), undefined, 'no key for its prefix');
  assert.equal(decryptValue(v20Value(), { v10: key, v20: key }, 'linux'), undefined, 'v20 is never attempted, even with a key in hand');
});

test('prefixOf reads the 3-byte marker; an unmarked blob has none', () => {
  assert.equal(prefixOf(posixValue('v11', 'x', deriveKey('a', 'linux'))), 'v11');
  assert.equal(prefixOf(v20Value()), 'v20');
  assert.equal(prefixOf(Buffer.from('xyz')), undefined);
});

test('decryptValue: the Windows scheme (AES-256-GCM) round-trips with its own key; the wrong key fails the auth tag, not a crash', () => {
  const key = randomBytes(32);
  const value = windowsValue('swordfish', key);
  assert.equal(decryptValue(value, { v10: key }, 'win32'), 'swordfish');
  assert.equal(decryptValue(value, { v10: randomBytes(32) }, 'win32'), undefined);
});

test('systemKeys(linux): v10 is always the fixed "peanuts" key; v20 is never looked up', async () => {
  const keys = systemKeys('linux');
  assert.deepEqual(await keys('chrome', 'v10'), deriveKey(PEANUTS, 'linux'));
  assert.equal(await keys('chrome', 'v20'), undefined);
});

test('systemKeys(win32): v10 needs a `dir` (its own Local State); unwraps a DPAPI-wrapped key with this PC\'s own DPAPI (a made-up key, never a real one)', { skip: process.platform !== 'win32' ? 'DPAPI only exists on Windows' : false }, async () => {
  await withTmp(async (tmp) => {
    const fakeKey = randomBytes(32);
    const wrapped = await new Promise<Buffer>((resolve, reject) => {
      const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Add-Type -AssemblyName System.Security;$b=[Console]::In.ReadToEnd().Trim();$bytes=[Convert]::FromBase64String($b);$out=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Convert]::ToBase64String($out))'],
        { windowsHide: true, timeout: 30_000 }, (error, stdout) => error ? reject(error) : resolve(Buffer.from(String(stdout).trim(), 'base64')));
      child.stdin!.end(fakeKey.toString('base64'), 'utf8');
    });
    const dir = path.join(tmp, 'User Data');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: Buffer.concat([Buffer.from('DPAPI', 'latin1'), wrapped]).toString('base64') } }));
    const keys = systemKeys('win32');
    const unwrapped = await keys('chrome', 'v10', dir);
    assert.deepEqual(unwrapped, fakeKey, 'the key this PC\'s own DPAPI gives back is exactly the one it was given, for the signed-in user only – no PIN, no master password');
    assert.equal(await keys('chrome', 'v10'), undefined, 'no dir: no key');
    assert.equal(await keys('chrome', 'v20', dir), undefined, 'v20 is never looked up, on any OS');
  });
});

// ---------------------------------------------------------------- browser-count (no decryption)

test('chromiumRows counts rows with a non-empty password, undecrypted; blacklisted and empty-password rows are excluded by SQL', () =>
  withTmp(async (tmp) => {
    const file = path.join(tmp, 'Login Data');
    const key = deriveKey(PEANUTS, 'linux');
    fakeLoginData(file, [
      { origin: 'https://a.example', user: 'ada', password: posixValue('v10', 'p1', key) },
      { origin: 'https://b.example', user: 'bea', password: v20Value() },
      { origin: 'https://c.example', user: 'cleo', password: posixValue('v10', 'p3', deriveKey('wrong', 'linux')) },
      { origin: 'https://never.example', user: 'nope', password: Buffer.alloc(0), blacklisted: true },
      { origin: 'https://empty.example', user: 'none', password: Buffer.alloc(0) },
    ]);
    assert.equal(await chromiumRows(file, tmp), 3, 'the 3 rows with a password, whatever their prefix – nothing was opened to count them');
    assert.equal(await countLogins({ id: 'chrome:Default', browser: 'chrome', label: 'Chrome', loginData: file }, tmp), 3);
    assert.equal(await countLogins({ id: 'chrome:Default', browser: 'chrome', label: 'Chrome' }, tmp), undefined, 'no loginData: nothing to count');
  }));

// ---------------------------------------------------------------- browser-scan

test('scanBrowsers finds every Chromium profile with a Login Data; profilesOf names it from Local State, else the folder; publicSource keeps no path', () =>
  withTmp((home) => {
    const localAppData = path.join(home, 'AppData', 'Local');
    const chromeDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
    mkdirSync(path.join(chromeDir, 'Default'), { recursive: true });
    mkdirSync(path.join(chromeDir, 'Profile 1'), { recursive: true });
    writeFileSync(path.join(chromeDir, 'Default', 'Login Data'), 'stub');
    writeFileSync(path.join(chromeDir, 'Profile 1', 'Login Data'), 'stub');
    writeFileSync(path.join(chromeDir, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person 1' }, 'Profile 1': { name: 'Work' } } } }));
    const braveDir = path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data');
    mkdirSync(path.join(braveDir, 'Default'), { recursive: true }); // no Login Data: Brave is installed but never signed in with saved passwords

    const env = { home, platform: 'win32' as const, env: { LOCALAPPDATA: localAppData } };
    const found = scanBrowsers(env);
    assert.deepEqual(found.map((s) => s.id).sort(), ['chrome:Default', 'chrome:Profile_1']);
    assert.deepEqual(new Set(found.map((s) => s.label)), new Set(['Chrome (Person 1)', 'Chrome (Work)']), 'two profiles: each gets its Local State name in parens');
    const one = found.find((s) => s.id === 'chrome:Default')!;
    assert.equal(one.dir, chromeDir);
    assert.equal(one.loginData, path.join(chromeDir, 'Default', 'Login Data'));
    assert.deepEqual(publicSource(one), { id: 'chrome:Default', browser: 'chrome', label: 'Chrome (Person 1)' }, 'no file path leaves the module');
    assert.deepEqual(profilesOf(chromeDir).map((p) => p.folder), ['Default', 'Profile 1']);
  }));

test('scanBrowsers: a single profile keeps the plain browser name (no "(...)")', () =>
  withTmp((home) => {
    const localAppData = path.join(home, 'AppData', 'Local');
    const dir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
    mkdirSync(path.join(dir, 'Default'), { recursive: true });
    writeFileSync(path.join(dir, 'Default', 'Login Data'), 'stub');
    const found = scanBrowsers({ home, platform: 'win32', env: { LOCALAPPDATA: localAppData } });
    assert.deepEqual(found.map((s) => s.label), ['Chrome']);
  }));

// ---------------------------------------------------------------- browser-read

test('readChromium: decrypts what it can, counts a mismatched key as locked and an app-bound (v20) row apart from it, and maps origin/username', () =>
  withTmp(async (tmp) => {
    const file = path.join(tmp, 'Login Data');
    const key = deriveKey(PEANUTS, 'linux');
    fakeLoginData(file, [
      { origin: 'https://github.com/login', user: 'ada@example.com', password: posixValue('v10', 'pw-correct-1', key) },
      { origin: 'https://b.example/', user: 'bea', password: posixValue('v10', 'pw-wrong-key', deriveKey('other', 'linux')) },
      { origin: 'https://c.example/', user: 'cleo', password: v20Value() },
    ]);
    const read = await readChromium(file, 'chrome', systemKeys('linux'), tmp, undefined, 'linux');
    assert.equal(read.logins.length, 1);
    assert.equal(read.locked, 1);
    assert.equal(read.appBound, 1);
    const login = read.logins[0];
    assert.equal(login.password, 'pw-correct-1');
    assert.equal(login.username, 'ada@example.com');
    assert.equal(login.url, 'https://github.com/login');
    assert.equal(login.name, 'github.com');
  }));

// ---------------------------------------------------------------- browser-import

test('listBrowserSources / findSource / readSource wire scan, count and read together; a locked or app-bound row is counted and named, never dropped silently', () =>
  withTmp(async (tmp) => {
    const dir = path.join(tmp, '.config', 'google-chrome', 'Default');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'Login Data');
    const key = deriveKey(PEANUTS, 'linux');
    fakeLoginData(file, [
      { origin: 'https://ok.example/', user: 'ok', password: posixValue('v10', 'pw-ok', key) },
      { origin: 'https://bound.example/', user: 'bound', password: v20Value() },
    ]);
    const env = { home: tmp, platform: 'linux' as const, env: {}, keys: systemKeys('linux'), tmp: path.join(tmp, 'copies') };
    const sources = await listBrowserSources(env);
    assert.equal(sources.length, 1);
    assert.equal(sources[0].logins, 2, 'the count is a row count: both rows, before anything is decrypted');
    assert.equal((sources[0] as { loginData?: string }).loginData, undefined, 'the public list never carries a file path');

    const id0 = sources[0].id;
    assert.ok(findSource(env, id0));
    assert.equal(findSource(env, 'nope:Default'), undefined);

    const parsed = await readSource(env, findSource(env, id0)!);
    assert.equal(parsed.items.length, 1);
    const [login] = parsed.items;
    assert.equal(login.type, 'login');
    assert.equal((login as { password: string }).password, 'pw-ok');
    assert.equal(parsed.skipped, 1);
    assert.equal(parsed.skippedEntries.length, 1);
    assert.match(parsed.skippedEntries[0].reason, /app-bound encryption/);
    assert.equal(parsed.skippedEntries[0].reason, APP_BOUND_REASON('Chrome'));
  }));

test('importParsed(vault, parsed, {fromBrowser: true}) is the same one write path as every other import: a browser login lands host-only, no title or tag from the page', () =>
  withTmp(async (tmp) => {
    const dir = path.join(tmp, 'Default');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'Login Data');
    const key = deriveKey(PEANUTS, 'linux');
    fakeLoginData(file, [{ origin: 'https://accounts.example.com/signin?next=/home', user: 'ok@example.com', password: posixValue('v10', 'pw-ok', key) }]);
    const env = { home: tmp, platform: 'linux' as const, env: {}, keys: systemKeys('linux'), tmp: path.join(tmp, 'copies') };
    const parsed = await readSource(env, { id: 'chrome:Default', browser: 'chrome', label: 'Chrome', loginData: file });
    const { vault, clock } = vaultServices();
    const result = await importParsed(vault, parsed, { now: clock.now(), fromBrowser: true });
    assert.equal(result.added, 1);
    const [group] = vault.groups();
    assert.equal(group.label, 'accounts.example.com', 'host only – no page path, no query string, no title from the page');
    assert.equal(group.source, 'example.com', 'the registrable domain – provenance only, same as every other import');
  }));

test('readSource: a Login Data that cannot be opened at all is one failed, person-readable entry, not a silent drop', () =>
  withTmp(async (tmp) => {
    const env = { home: tmp, platform: 'linux' as const, env: {}, tmp: path.join(tmp, 'copies') };
    const parsed = await readSource(env, { id: 'chrome:Default', browser: 'chrome', label: 'Chrome', loginData: path.join(tmp, 'missing', 'Login Data') });
    assert.equal(parsed.items.length, 0);
    assert.equal(parsed.skipped, 1);
    assert.match(parsed.skippedEntries[0].reason, /could not be read/);
  }));

test('LOCKED_REASON names the browser and admits the keyring may differ; APP_BOUND_REASON says only Chrome itself can unlock it', () => {
  assert.match(LOCKED_REASON('Chrome'), /Chrome.*keyring.*may differ/s);
  assert.match(APP_BOUND_REASON('Chrome'), /only Chrome itself can unlock/);
});

// ---------------------------------------------------------------- the RPCs: never an agent's own call, Trust-gated

const WINDOW: ClientScope = { kind: 'owner', person: true };

test('secrets.browserSources and secrets.browserImport are declared `person` – the one call an agent\'s own wf must never make, in any mode', () => {
  assert.equal(declaredNeed('secrets.browserSources'), 'person');
  assert.equal(declaredNeed('secrets.browserImport'), 'person');
});

function vaultServices() {
  const db = new Db(':memory:');
  migrate(db);
  const clock = new ManualClock(Date.UTC(2026, 11, 15, 9));
  const host = {
    encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
    decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
  };
  const vault = new SecretVault({ db, host, clock });
  return { db, clock, vault };
}

test('the handlers are Trust-gated on top of the person-only call rule: Secure mode refuses with an honest reason before anything is scanned', () =>
  withTmp(async (tmp) => {
    const { vault } = vaultServices();
    const table = new HandlerTable();
    register(table);
    let mode: 'trust' | 'secure' = 'secure';
    const services = { secrets: vault, settings: { get: () => ({ security: { mode } }) }, paths: { temp: path.join(tmp, 'app-temp') } } as unknown as RuntimeServices;
    const call = (method: string, params: unknown) => Promise.resolve(table.get(method)!.handler(params as never, {
      scope: WINDOW, services, extras: {} as HandlerContext['extras'], topics: new Set(), signal: new AbortController().signal,
    }));
    // Secure mode: both calls refuse before touching this PC's own browsers at all (the rejection happens first).
    await assert.rejects(call('secrets.browserSources', {}), /Trust AI mode/);
    await assert.rejects(call('secrets.browserImport', { ids: [] }), /Trust AI mode/);
    // Trust AI mode: the gate opens. An empty id list is a clean, deterministic way to see the call go through
    // without this test depending on what browsers happen to be on the machine that runs it.
    mode = 'trust';
    const imported = await call('secrets.browserImport', { ids: [] }) as { results: unknown[] };
    assert.deepEqual(imported, { results: [] });
  }));
