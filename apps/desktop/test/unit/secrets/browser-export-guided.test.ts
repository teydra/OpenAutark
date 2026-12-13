// The guided export (owner 09.12.2026; design cuts 3 and 4 and the one-step addition): the page opens, Autark takes ONE password CSV
// from Downloads – only one newer than the click, by the folder's own events – imports it and deletes it; an older CSV, a CSV
// that is no password export and every other file stay untouched. Everything runs in a temp folder with a fake "browser" that
// writes the file when its page "opens"; nothing is checked in and nothing outside the temp folder is read.
// Owns: these assertions only. Never: a real browser or the real Downloads folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, closeSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { deleteLeftExports, launchCommand, leftExports, runGuidedExport, takeExportedFile } from '../../../src/runtime/secrets/browser-export-guided.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { registerBrowserImport } from '../../../src/runtime/rpc/handlers/browser-import.ts';
import { exportAddress, exportInstruction, type BrowserKind } from '../../../src/shared/model/browser-export.ts';
import { CsvLimitError, MAX_IMPORT_CHARS, type ParsedExport } from '../../../src/runtime/secrets/import-parse.ts';

const CSV = (user: string, pass: string) => `name,url,username,password,note\nexample.test,https://example.test/,${user},${pass},\n`;

function folder() {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-guided-'));
  const downloads = path.join(base, 'Downloads');
  mkdirSync(downloads);
  return { base, downloads, done: () => rmSync(base, { recursive: true, force: true }) };
}
const ago = (file: string, ms: number) => utimesSync(file, new Date(Date.now() - ms), new Date(Date.now() - ms));

test('only an accepted CSV reaches the import and cleanup callbacks at the 10,000-login boundary', async () => {
  const t = folder();
  try {
    const file = path.join(t.downloads, 'export.csv');
    const row = 'example.test,https://example.test/,u,test-pass,\n';
    const full = CSV('u', 'test-pass') + row.repeat(9_999);
    const events: string[] = [];
    const take = () => takeExportedFile(file,
      async ({ items }) => { events.push(`import ${items.length}`); },
      ({ kept }) => { events.push(kept ? 'kept' : 'deleted'); });
    writeFileSync(file, full);
    assert.equal(await take(), 'taken');
    assert.deepEqual(events, ['import 10000', 'deleted']);
    assert.ok(!existsSync(file));

    events.length = 0;
    writeFileSync(file, full + row);
    assert.ok(await take() instanceof CsvLimitError);
    assert.deepEqual(events, []);
    assert.equal(readFileSync(file, 'utf8'), full + row);
  } finally { t.done(); }
});

test('only the CSV written after the click is taken, imported and deleted; the older one and other files stay', async () => {
  const t = folder();
  try {
    const old = path.join(t.downloads, 'Chrome Passwords (1).csv');
    writeFileSync(old, CSV('old-user', 'old-pass-1'));
    ago(old, 60_000);
    writeFileSync(path.join(t.downloads, 'report.csv'), 'a,b\n1,2\n');
    const taken: Array<{ parsed: ParsedExport; name: string }> = [];
    const fresh = path.join(t.downloads, 'Chrome Passwords.csv');
    const outcome = await runGuidedExport({
      folders: [t.downloads], browser: 'chrome', since: Date.now(), settleMs: 50,
      launch: async () => { setTimeout(() => writeFileSync(fresh, CSV('probe-user', 'probe-pass-2')), 30); }, // the person clicks Export
      take: async (parsed, name) => { taken.push({ parsed, name }); assert.ok(existsSync(fresh), 'the file is still there while it is imported'); },
    });
    assert.equal(outcome, 'imported');
    assert.equal(taken.length, 1);
    assert.equal(taken[0].name, 'Chrome Passwords.csv');
    assert.deepEqual(taken[0].parsed.items.map((item) => item.type === 'login' && item.username), ['probe-user']);
    assert.equal(existsSync(fresh), false, 'the exported file is deleted');
    assert.ok(existsSync(old), 'an older export is not ours to touch');
    assert.deepEqual(readdirSync(t.downloads).sort(), ['Chrome Passwords (1).csv', 'report.csv']);
  } finally { t.done(); }
});

test('the file is deleted even when the import fails; a file that is no password export is left alone and the wait goes on', async () => {
  const t = folder();
  try {
    const file = path.join(t.downloads, 'logins.csv');
    await assert.rejects(runGuidedExport({
      folders: [t.downloads], browser: 'chrome', since: Date.now(), settleMs: 50,
      launch: async () => { setTimeout(() => writeFileSync(file, CSV('u', 'p-1')), 20); },
      take: async () => { throw new Error('the vault is closed'); },
    }), /vault is closed/);
    assert.equal(existsSync(file), false, 'deleted although the import threw');
    // a "passwords" CSV that holds no passwords is not ours; the real one that follows is taken
    const notOurs = path.join(t.downloads, 'my passwords list.csv');
    const real = path.join(t.downloads, 'Edge Passwords.csv');
    let count = 0;
    const outcome = await runGuidedExport({
      folders: [t.downloads], browser: 'chrome', since: Date.now(), settleMs: 50,
      launch: async () => { setTimeout(() => writeFileSync(notOurs, 'title,year\nA book,2020\n'), 10); setTimeout(() => writeFileSync(real, CSV('u2', 'p-2')), 200); },
      take: async () => { count++; },
    });
    assert.equal(outcome, 'imported');
    assert.equal(count, 1);
    assert.ok(existsSync(notOurs));
    assert.equal(existsSync(real), false);
  } finally { t.done(); }
});

test('cancel and timeout end the wait; an old file alone never imports', async () => {
  const t = folder();
  try {
    const old = path.join(t.downloads, 'Chrome Passwords.csv');
    writeFileSync(old, CSV('o', 'p-3'));
    ago(old, 120_000);
    const take = async () => { assert.fail('nothing newer than the click exists'); };
    assert.equal(await runGuidedExport({ folders: [t.downloads], browser: 'chrome', since: Date.now(), launch: async () => undefined, take, timeoutMs: 120 }), 'timeout');
    const stop = new AbortController();
    const waiting = runGuidedExport({ folders: [t.downloads], browser: 'chrome', since: Date.now(), launch: async () => undefined, take, signal: stop.signal });
    setTimeout(() => stop.abort(), 30);
    assert.equal(await waiting, 'cancelled');
    assert.ok(existsSync(old));
    await assert.rejects(runGuidedExport({ folders: [t.downloads], browser: 'chrome', since: Date.now(), launch: async () => { throw new Error('Chrome could not be opened'); }, take }), /could not be opened/);
  } finally { t.done(); }
});

/** One wait over a Downloads folder into which `write` puts files after the click; how it ended and what was taken. */
async function wait(downloads: string, browser: BrowserKind, write: () => void, during: () => void = () => undefined) {
  const taken: string[] = [];
  const outcome = await runGuidedExport({
    folders: [downloads], browser, since: Date.now() - 5, settleMs: 30, timeoutMs: 400,
    launch: async () => { setTimeout(write, 10); },
    take: async (_parsed, name) => { taken.push(name); during(); },
  });
  return { outcome, taken };
}

test('a symlink is never imported or deleted, and neither is its target', async () => {
  const t = folder();
  try {
    const target = path.join(t.base, 'elsewhere.csv');
    const link = path.join(t.downloads, 'Chrome Passwords.csv');
    writeFileSync(target, CSV('u', 'p-s'));
    assert.deepEqual(await wait(t.downloads, 'chrome', () => symlinkSync(target, link)), { outcome: 'timeout', taken: [] });
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.ok(existsSync(target));
  } finally { t.done(); }
});

test('only the chosen browser\'s exact export header is taken; any other password CSV stays where it is', async () => {
  const t = folder();
  try {
    const firefox = '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://example.test","u","p-f","","","{g}","1","1","1"\n';
    const others: Record<string, string> = {
      'my passwords.csv': 'url,username,password\nexample.test,u,p-1\n',
      'more passwords.csv': 'name,url,username,password,note,otpauth\nx,https://example.test,u,p-2,,\n',
      'Title passwords.csv': 'Name,URL,Username,Password\nx,https://example.test,u,p-3\n',
      'logins.csv': firefox,
    };
    const done = await wait(t.downloads, 'chrome', () => { for (const [name, text] of Object.entries(others)) writeFileSync(path.join(t.downloads, name), text); });
    assert.deepEqual(done, { outcome: 'timeout', taken: [] });
    assert.deepEqual(readdirSync(t.downloads).sort(), Object.keys(others).sort());
    rmSync(path.join(t.downloads, 'logins.csv'));
    assert.deepEqual(await wait(t.downloads, 'firefox', () => writeFileSync(path.join(t.downloads, 'logins.csv'), firefox)), { outcome: 'imported', taken: ['logins.csv'] });
    const short = () => writeFileSync(path.join(t.downloads, 'Edge Passwords.csv'), '﻿name,url,username,password\r\nx,https://example.test,u,p-4\r\n');
    assert.deepEqual(await wait(t.downloads, 'edge', short), { outcome: 'imported', taken: ['Edge Passwords.csv'] });
  } finally { t.done(); }
});

test('a file over the size limit is left alone; a file put in the taken one\'s place is not deleted', async () => {
  const t = folder();
  try {
    const big = path.join(t.downloads, 'Chrome Passwords big.csv');
    assert.deepEqual(await wait(t.downloads, 'chrome', () => writeFileSync(big, CSV('u', 'x'.repeat(MAX_IMPORT_CHARS)))), { outcome: 'unreadable', taken: [] });
    assert.ok(existsSync(big));
    rmSync(big);
    const file = path.join(t.downloads, 'Chrome Passwords.csv');
    const other = path.join(t.downloads, 'keep.txt');
    writeFileSync(other, 'someone else\'s file');
    const done = await wait(t.downloads, 'chrome', () => writeFileSync(file, CSV('u', 'p-5')), () => renameSync(other, file));
    assert.equal(done.outcome, 'imported');
    assert.equal(readFileSync(file, 'utf8'), 'someone else\'s file');
  } finally { t.done(); }
});

test('cancelling an export whose CSV had already arrived names it, so the person can delete it', async () => {
  const t = folder();
  try {
    const firefox = path.join(t.base, 'home', '.mozilla', 'firefox');
    mkdirSync(firefox, { recursive: true });
    writeFileSync(path.join(firefox, 'profiles.ini'), '[Profile0]\n');
    writeFileSync(path.join(t.downloads, 'old passwords.csv'), 'a');
    ago(path.join(t.downloads, 'old passwords.csv'), 60_000);
    const report = path.join(t.downloads, 'report.csv'); // a CSV that is no password export is never called one
    const table = new HandlerTable();
    const ctx = { scope: { kind: 'owner', person: true }, services: { paths: { temp: path.join(t.base, 'tmp') }, host: {} }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
    registerBrowserImport(table, () => ({
      home: path.join(t.base, 'home'), platform: 'linux', folders: [t.downloads], tmp: path.join(t.base, 'tmp'),
      // the file lands (a moment after the click – file times are coarser than the clock) and the person cancels before it has settled
      launch: async () => {
        setTimeout(() => { writeFileSync(report, 'a,b\n1,2\n'); writeFileSync(path.join(t.downloads, 'logins.csv'), '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n'); }, 20);
        setTimeout(() => void table.get('secrets.browserCancel')!.handler(undefined as never, ctx), 60);
      },
    }));
    const answer = await table.get('secrets.browserExport')!.handler({ id: 'firefox' } as never, ctx);
    assert.deepEqual(answer, { outcome: 'cancelled', left: [path.join(t.downloads, 'logins.csv')] });
    assert.ok(existsSync(path.join(t.downloads, 'logins.csv')), 'named, not deleted');
    assert.deepEqual(leftExports([path.join(t.base, 'missing')], 0), []);
  } finally { t.done(); }
});

test('secrets.browserExport: opens the page, imports the CSV into the catalog, deletes it and answers with counts only', async () => {
  const t = folder();
  try {
    const db = new Db(':memory:');
    migrate(db);
    const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a), decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8') };
    const vault = new SecretVault({ db, host, clock: new ManualClock() });
    const firefox = path.join(t.base, 'home', '.mozilla', 'firefox');
    mkdirSync(firefox, { recursive: true });
    writeFileSync(path.join(firefox, 'profiles.ini'), '[Profile0]\n');
    const opened: string[] = [];
    const table = new HandlerTable();
    registerBrowserImport(table, () => ({
      home: path.join(t.base, 'home'), platform: 'linux', folders: [t.downloads], tmp: path.join(t.base, 'tmp'),
      launch: async (source) => { opened.push(source.page!); setTimeout(() => writeFileSync(path.join(t.downloads, 'logins.csv'), 'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://example.test,probe-user,probe-pass-4,,,{g},1,1,1\n'), 20); },
    }));
    const ctx = { scope: { kind: 'owner', person: true }, services: { paths: { temp: path.join(t.base, 'tmp') }, host: {}, secrets: vault, clock: new ManualClock(), org: { list: () => [] } }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
    const answer = await table.get('secrets.browserExport')!.handler({ id: 'firefox' } as never, ctx) as { outcome: string; result?: { format: string; added: number } };
    assert.deepEqual(opened, [exportAddress('firefox')]);
    assert.equal(answer.outcome, 'imported');
    assert.deepEqual([answer.result?.format, answer.result?.added], ['Firefox', 1]);
    assert.deepEqual((answer as { file?: unknown }).file, { path: path.join(t.downloads, 'logins.csv'), kept: false }, 'the answer says where the file was');
    assert.deepEqual(readdirSync(t.downloads), []);
    assert.ok(!JSON.stringify(answer).includes('probe-pass'), 'no value in the answer');
    await assert.rejects(Promise.resolve(table.get('secrets.browserExport')!.handler({ id: 'chrome' } as never, ctx)), /not found/);
  } finally { t.done(); }
});

test('a German Chrome export saved to Documents is taken: any localized file name, any of the export folders', async () => {
  const t = folder();
  try {
    const documents = path.join(t.base, 'OneDrive', 'Dokumente');
    mkdirSync(documents, { recursive: true });
    writeFileSync(path.join(documents, 'Haushalt.csv'), 'a,b\n1,2\n');
    ago(path.join(documents, 'Haushalt.csv'), 60_000);
    const file = path.join(documents, 'Chrome-Passwörter.csv');
    const taken: string[] = [];
    const outcome = await runGuidedExport({
      folders: [t.downloads, documents], browser: 'chrome', since: Date.now() - 5, settleMs: 30, timeoutMs: 2000,
      launch: async () => { setTimeout(() => writeFileSync(file, CSV('u', 'p-de')), 10); },
      take: async (_parsed, name) => { taken.push(name); },
    });
    assert.deepEqual([outcome, taken], ['imported', ['Chrome-Passwörter.csv']]);
    assert.deepEqual(readdirSync(documents), ['Haushalt.csv']);
  } finally { t.done(); }
});

test('secrets.browserExport watches the folders the app names (Downloads and Documents, wherever the OS put them)', async () => {
  const t = folder();
  try {
    const documents = path.join(t.base, 'Dokumente');
    mkdirSync(documents);
    mkdirSync(path.join(t.base, 'home', '.mozilla', 'firefox'), { recursive: true });
    writeFileSync(path.join(t.base, 'home', '.mozilla', 'firefox', 'profiles.ini'), '[Profile0]\n');
    const left = path.join(documents, 'Chrome-Passwörter.csv');
    const table = new HandlerTable();
    registerBrowserImport(table, () => ({
      home: path.join(t.base, 'home'), platform: 'linux', tmp: path.join(t.base, 'tmp'),
      launch: async () => { setTimeout(() => writeFileSync(left, CSV('u', 'p-left')), 20); setTimeout(() => void table.get('secrets.browserCancel')!.handler(undefined as never, ctx), 80); },
    }));
    const host = { userFolders: async () => ({ downloads: t.downloads, documents, desktop: path.join(t.base, 'Desktop') }) };
    const ctx = { scope: { kind: 'owner', person: true }, services: { paths: { temp: path.join(t.base, 'tmp') }, host }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
    // a Chrome file while Firefox was chosen: not imported, but named as a password file that is still there
    assert.deepEqual(await table.get('secrets.browserExport')!.handler({ id: 'firefox' } as never, ctx), { outcome: 'cancelled', left: [left] });
  } finally { t.done(); }
});

test('the page and the one line the panel shows come from one place; only Firefox gets the address on its command line', () => {
  assert.equal(exportAddress('chrome'), 'chrome://password-manager/settings');
  assert.equal(exportAddress('edge'), 'edge://settings/autofill/passwords');
  assert.equal(exportAddress('firefox'), 'about:logins');
  // the steps in the order they happen: the page, the clicks, the PIN or password, then the file
  const tail = ", enter your computer's PIN or password if it asks, then save the file anywhere – Autark finds it.";
  assert.equal(exportInstruction('chrome', true), 'The address is copied. In the Chrome window that opened, paste it in the address bar (Ctrl+V, Enter), then click "Download file" next to "Export passwords"' + tail);
  assert.equal(exportInstruction('edge', true), 'The address is copied. In the Edge window that opened, paste it in the address bar (Ctrl+V, Enter), then click ⋯ next to "Passwords" › "Export passwords" › "Export"' + tail);
  // the clipboard refused: nothing to paste, so the line names the address
  assert.equal(exportInstruction('chrome', false), 'In the Chrome window that opened, type chrome://password-manager/settings in the address bar (Enter), then click "Download file" next to "Export passwords"' + tail);
  assert.equal(exportInstruction('firefox'), 'In the Firefox window that opened, click ⋯ › "Export Passwords…" › "Continue with export"' + tail);
  // a German Autark: the words the browser shows (Chrome 159 real run; Edge 159 de.pak: "Kennwörter"; Firefox aboutLogins.ftl: "Weiter mit Export"), each with its English word in brackets
  assert.match(exportInstruction('chrome', true, true), /click "Datei herunterladen" \(Download file\) next to "Passwörter exportieren" \(Export passwords\), enter your/);
  assert.match(exportInstruction('edge', true, true), /click ⋯ next to "Kennwörter" \(Passwords\) › "Kennwörter exportieren" \(Export passwords\) › "Exportieren" \(Export\), enter your/);
  assert.match(exportInstruction('firefox', false, true), /click ⋯ › "Passwörter exportieren…" \(Export Passwords…\) › "Weiter mit Export" \(Continue with export\), enter your/);
  assert.doesNotMatch(exportInstruction('edge', true, true), /Passwörter/, 'Edge says Kennwörter, never Chrome\'s word');
  assert.doesNotMatch(exportInstruction('chrome', true) + exportInstruction('firefox'), /Downloads/, 'any folder works, so no folder is named');
  assert.deepEqual(launchCommand('chrome', 'chrome://password-manager/settings', 'win32'), { file: 'cmd.exe', args: ['/c', 'start', '', 'chrome'] });
  assert.deepEqual(launchCommand('chrome', 'chrome://password-manager/settings', 'win32', 'C:\\temp\\profile'), { file: 'cmd.exe', args: ['/c', 'start', '', 'chrome', '--user-data-dir=C:\\temp\\profile'] });
  assert.deepEqual(launchCommand('firefox', 'about:logins', 'linux'), { file: 'firefox', args: ['about:logins'] });
  assert.deepEqual(launchCommand('edge', 'edge://settings/autofill/passwords', 'darwin'), { file: 'open', args: ['-n', '-a', 'Microsoft Edge', '--args'] });
});

test('an export saved to the Desktop is taken, with the folders the app names and with the home folder\'s own, and the answer says where it was', async () => {
  for (const named of [true, false]) {
    const t = folder();
    try {
      const home = path.join(t.base, 'home');
      const desktop = named ? path.join(t.base, 'OneDrive', 'Desktop') : path.join(home, 'Desktop');
      mkdirSync(desktop, { recursive: true });
      mkdirSync(path.join(home, '.mozilla', 'firefox'), { recursive: true });
      writeFileSync(path.join(home, '.mozilla', 'firefox', 'profiles.ini'), '[Profile0]\n');
      const file = path.join(desktop, 'Passwörter.csv');
      const db = new Db(':memory:');
      migrate(db);
      const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8') };
      const secrets = new SecretVault({ db, host, clock: new ManualClock() });
      const userFolders = named ? async () => ({ downloads: t.downloads, documents: path.join(t.base, 'Documents'), desktop }) : undefined;
      const table = new HandlerTable();
      registerBrowserImport(table, () => ({
        home, platform: 'linux', tmp: path.join(t.base, 'tmp'),
        launch: async () => { setTimeout(() => writeFileSync(file, 'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://example.test,probe-user,probe-pass-6,,,{g},1,1,1\n'), 20); },
      }));
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 3000); // a folder that is not watched ends in 'cancelled', not in a 10 minute wait
      const ctx = { scope: { kind: 'owner', person: true }, services: { paths: { temp: path.join(t.base, 'tmp') }, secrets, host: { userFolders }, clock: new ManualClock(), org: { list: () => [] } }, extras: {}, topics: new Set(), signal: stop.signal } as never;
      const answer = await table.get('secrets.browserExport')!.handler({ id: 'firefox' } as never, ctx) as { outcome: string; file?: unknown };
      clearTimeout(timer);
      assert.deepEqual([answer.outcome, answer.file], ['imported', { path: file, kept: false }]);
      assert.equal(existsSync(file), false);
    } finally { t.done(); }
  }
});

test('the exported file is overwritten with zeros before it is deleted', { skip: process.platform === 'win32' }, async () => {
  const t = folder();
  let held: number | undefined;
  try {
    const file = path.join(t.downloads, 'Chrome Passwords.csv');
    const outcome = await runGuidedExport({
      folders: [t.downloads], browser: 'chrome', since: Date.now() - 5, settleMs: 30, timeoutMs: 2000,
      launch: async () => { setTimeout(() => writeFileSync(file, CSV('u', 'p-overwrite')), 10); },
      take: async () => { held = openSync(file, 'r'); }, // a handle opened now still reads the file after the unlink
    });
    assert.equal(outcome, 'imported');
    assert.equal(existsSync(file), false);
    const rest = readFileSync(held!);
    assert.ok(rest.length > 0 && rest.every((byte) => byte === 0), 'only zeros were left in the file');
  } finally { if (held !== undefined) closeSync(held); t.done(); }
});

test('a file with a second name (hard link) is only unlinked, never written to: the other name keeps its content', async () => {
  const t = folder();
  try {
    const file = path.join(t.downloads, 'Chrome Passwords.csv');
    const twin = path.join(t.base, 'twin.bin');
    const outcome = await runGuidedExport({
      folders: [t.downloads], browser: 'chrome', since: Date.now() - 5, settleMs: 30, timeoutMs: 2000,
      launch: async () => { setTimeout(() => writeFileSync(file, CSV('u', 'p-twin')), 10); },
      take: async () => { linkSync(file, twin); },
    });
    assert.equal(outcome, 'imported');
    assert.equal(existsSync(file), false, 'the export file is deleted');
    assert.equal(readFileSync(twin, 'utf8'), CSV('u', 'p-twin'), 'no zeros reached the other name');
  } finally { t.done(); }
});

/** A Firefox browserExport call against temp folders: `files` are written when the browser "opens", `after` runs once they are there. */
function firefoxRun(t: ReturnType<typeof folder>, files: Array<[string, string]>, after?: () => void) {
  const home = path.join(t.base, 'home');
  mkdirSync(path.join(home, '.mozilla', 'firefox'), { recursive: true });
  writeFileSync(path.join(home, '.mozilla', 'firefox', 'profiles.ini'), '[Profile0]\n');
  const db = new Db(':memory:');
  migrate(db);
  const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8') };
  const secrets = new SecretVault({ db, host, clock: new ManualClock() });
  const table = new HandlerTable();
  registerBrowserImport(table, () => ({
    home, platform: 'linux', folders: [t.downloads], tmp: path.join(t.base, 'tmp'),
    launch: async () => { setTimeout(() => { for (const [name, text] of files) writeFileSync(path.join(t.downloads, name), text); after?.(); }, 20); },
  }));
  const ctx = { scope: { kind: 'owner', person: true }, services: { paths: { temp: path.join(t.base, 'tmp') }, host: {}, secrets, clock: new ManualClock(), org: { list: () => [] } }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
  return (method: string, params?: unknown) => Promise.resolve(table.get(method)!.handler(params as never, ctx)) as Promise<{ outcome?: string; file?: { path: string; kept: boolean }; left?: string[]; deleted?: string[] }>;
}
const FIREFOX = (user: string, pass: string) => `url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://example.test,${user},${pass},,,{g},1,1,1\n`;

test('a second export CSV (Export clicked twice) is named after a successful import, and Delete it removes it', async () => {
  const t = folder();
  try {
    const first = path.join(t.downloads, 'a-first.csv');
    const second = path.join(t.downloads, 'b-second.csv');
    const call = firefoxRun(t, [['a-first.csv', FIREFOX('u1', 'p-one')], ['b-second.csv', FIREFOX('u2', 'p-two')]]);
    const answer = await call('secrets.browserExport', { id: 'firefox' });
    assert.equal(answer.outcome, 'imported');
    const left = [first, second].filter((file) => existsSync(file));
    assert.equal(left.length, 1, 'one was imported and deleted, the other is still there');
    assert.deepEqual(answer.left, left, 'the one that is still there is named');
    assert.deepEqual(await call('secrets.browserDeleteLeft'), { deleted: left, left: [] });
    assert.deepEqual(readdirSync(t.downloads), []);
  } finally { t.done(); }
});

test('a file that was imported but could not be deleted is named too, and Delete it takes it by device and inode although the wipe changed it', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const t = folder();
  try {
    const file = path.join(t.downloads, 'logins.csv');
    const call = firefoxRun(t, [['logins.csv', FIREFOX('u', 'p-kept')]], () => chmodSync(t.downloads, 0o500)); // no delete in a read-only folder
    const answer = await call('secrets.browserExport', { id: 'firefox' });
    assert.deepEqual([answer.outcome, answer.file, answer.left], ['imported', { path: file, kept: true }, [file]]);
    assert.equal(readFileSync(file, 'utf8').includes('p-kept'), false, 'the passwords were zeroed even though the delete failed');
    assert.deepEqual(leftExports([t.downloads], 0), [], 'it no longer looks like an export: only its identity names it');
    assert.deepEqual(await call('secrets.browserDeleteLeft'), { deleted: [], left: [file] }, 'still read-only: still there, still named');
    chmodSync(t.downloads, 0o700);
    assert.deepEqual(await call('secrets.browserDeleteLeft'), { deleted: [file], left: [] });
    assert.equal(existsSync(file), false);
  } finally { chmodSync(t.downloads, 0o700); t.done(); }
});

test('a file that cannot be deleted is reported as still there', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const t = folder();
  try {
    const file = path.join(t.downloads, 'Chrome Passwords.csv');
    const said: unknown[] = [];
    const outcome = await runGuidedExport({
      folders: [t.downloads], browser: 'chrome', since: Date.now() - 5, settleMs: 30, timeoutMs: 2000,
      launch: async () => { setTimeout(() => writeFileSync(file, CSV('u', 'p-k')), 10); },
      take: async () => { chmodSync(t.downloads, 0o500); },
      taken: (one) => said.push(one),
    });
    assert.equal(outcome, 'imported');
    assert.deepEqual(said, [{ path: file, kept: true }]);
    assert.ok(existsSync(file));
  } finally { chmodSync(t.downloads, 0o700); t.done(); }
});

test('Delete it removes only the leftover export files that were named: same file, still an export, newer than the click', () => {
  const t = folder();
  try {
    const named = ['a.csv', 'b.csv', 'c.csv'].map((name) => path.join(t.downloads, name));
    const since = Date.now() - 5;
    for (const file of named) writeFileSync(file, CSV('u', 'p-l'));
    const left = leftExports([t.downloads], since);
    assert.deepEqual(left.map((one) => one.path).sort(), named);
    writeFileSync(path.join(t.downloads, 'later.csv'), CSV('u', 'p-later')); // not named to the person: never touched
    writeFileSync(path.join(t.base, 'new-b'), CSV('u', 'p-other'));
    renameSync(path.join(t.base, 'new-b'), named[1]); // another file under the same name
    writeFileSync(named[2], 'a,b\n1,2\n'); // the same file, no export any more
    const done = deleteLeftExports([t.downloads], since, left);
    assert.deepEqual([done.deleted, done.left.sort()], [[named[0]], [named[1], named[2]]]);
    assert.deepEqual(readdirSync(t.downloads).sort(), ['b.csv', 'c.csv', 'later.csv']);
  } finally { t.done(); }
});

test('a file left in OneDrive is said to be there, and secrets.browserDeleteLeft deletes it', async () => {
  const t = folder();
  try {
    const documents = path.join(t.base, 'OneDrive', 'Documents');
    mkdirSync(documents, { recursive: true });
    const firefox = path.join(t.base, 'home', 'AppData', 'Roaming', 'Mozilla', 'Firefox');
    mkdirSync(firefox, { recursive: true });
    writeFileSync(path.join(firefox, 'profiles.ini'), '[Profile0]\n');
    const file = path.join(documents, 'passwords.csv');
    const table = new HandlerTable();
    const ctx = { scope: { kind: 'owner', person: true }, services: { paths: { temp: path.join(t.base, 'tmp') }, host: {} }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
    // the variable's spelling does not matter to the pure check: Windows paths compare without case or slash direction
    registerBrowserImport(table, () => ({
      home: path.join(t.base, 'home'), platform: 'win32', env: { OneDrive: path.join(t.base, 'OneDrive') }, folders: [documents], tmp: path.join(t.base, 'tmp'),
      launch: async () => { // a Chrome file while Firefox was chosen, then Cancel
        setTimeout(() => writeFileSync(file, CSV('u', 'p-od')), 20);
        setTimeout(() => void table.get('secrets.browserCancel')!.handler(undefined as never, ctx), 80);
      },
    }));
    const call = (method: string, params?: unknown) => Promise.resolve(table.get(method)!.handler(params as never, ctx));
    assert.deepEqual(await call('secrets.browserExport', { id: 'firefox' }), { outcome: 'cancelled', left: [file], cloud: 'OneDrive' });
    assert.deepEqual(await call('secrets.browserDeleteLeft'), { deleted: [file], left: [], cloud: 'OneDrive' });
    assert.equal(existsSync(file), false);
    assert.deepEqual(await call('secrets.browserDeleteLeft'), { deleted: [], left: [] });
  } finally { t.done(); }
});
