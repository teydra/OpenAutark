// The guided export (owner 09.12.2026; design cuts 3 and 4 and the one-step addition): the page opens, Autark takes ONE password CSV
// from Downloads – only one newer than the click, by the folder's own events – imports it and deletes it; an older CSV, a CSV
// that is no password export and every other file stay untouched. Everything runs in a temp folder with a fake "browser" that
// writes the file when its page "opens"; nothing is checked in and nothing outside the temp folder is read.
// Owns: these assertions only. Never: a real browser or the real Downloads folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { launchCommand, runGuidedExport } from '../../../src/runtime/secrets/browser-export-guided.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { registerBrowserImport } from '../../../src/runtime/rpc/handlers/browser-import.ts';
import { exportAddress, exportInstruction } from '../../../src/shared/model/browser-export.ts';
import type { ParsedExport } from '../../../src/runtime/secrets/import-parse.ts';

const CSV = (user: string, pass: string) => `name,url,username,password,note\nexample.test,https://example.test/,${user},${pass},\n`;

function folder() {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-guided-'));
  const downloads = path.join(base, 'Downloads');
  mkdirSync(downloads);
  return { base, downloads, done: () => rmSync(base, { recursive: true, force: true }) };
}
const ago = (file: string, ms: number) => utimesSync(file, new Date(Date.now() - ms), new Date(Date.now() - ms));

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
      downloads: t.downloads, since: Date.now(), settleMs: 50,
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
      downloads: t.downloads, since: Date.now(), settleMs: 50,
      launch: async () => { setTimeout(() => writeFileSync(file, CSV('u', 'p-1')), 20); },
      take: async () => { throw new Error('the vault is closed'); },
    }), /vault is closed/);
    assert.equal(existsSync(file), false, 'deleted although the import threw');
    // a "passwords" CSV that holds no passwords is not ours; the real one that follows is taken
    const notOurs = path.join(t.downloads, 'my passwords list.csv');
    const real = path.join(t.downloads, 'Edge Passwords.csv');
    let count = 0;
    const outcome = await runGuidedExport({
      downloads: t.downloads, since: Date.now(), settleMs: 50,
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
    assert.equal(await runGuidedExport({ downloads: t.downloads, since: Date.now(), launch: async () => undefined, take, timeoutMs: 120 }), 'timeout');
    const stop = new AbortController();
    const waiting = runGuidedExport({ downloads: t.downloads, since: Date.now(), launch: async () => undefined, take, signal: stop.signal });
    setTimeout(() => stop.abort(), 30);
    assert.equal(await waiting, 'cancelled');
    assert.ok(existsSync(old));
    await assert.rejects(runGuidedExport({ downloads: t.downloads, since: Date.now(), launch: async () => { throw new Error('Chrome could not be opened'); }, take }), /could not be opened/);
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
      home: path.join(t.base, 'home'), platform: 'linux', downloads: t.downloads,
      launch: async (source) => { opened.push(source.page!); setTimeout(() => writeFileSync(path.join(t.downloads, 'logins.csv'), 'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://example.test,probe-user,probe-pass-4,,,{g},1,1,1\n'), 20); },
    }));
    const ctx = { scope: { kind: 'owner', person: true }, services: { secrets: vault, clock: new ManualClock(), org: { list: () => [] } }, extras: {}, topics: new Set(), signal: new AbortController().signal } as never;
    const answer = await table.get('secrets.browserExport')!.handler({ id: 'firefox' } as never, ctx) as { outcome: string; result?: { format: string; added: number } };
    assert.deepEqual(opened, [exportAddress('firefox')]);
    assert.equal(answer.outcome, 'imported');
    assert.deepEqual([answer.result?.format, answer.result?.added], ['Firefox', 1]);
    assert.deepEqual(readdirSync(t.downloads), []);
    assert.ok(!JSON.stringify(answer).includes('probe-pass'), 'no value in the answer');
    await assert.rejects(Promise.resolve(table.get('secrets.browserExport')!.handler({ id: 'chrome' } as never, ctx)), /not found/);
  } finally { t.done(); }
});

test('the page and the one line the panel shows come from one place; the launch command opens exactly that page', () => {
  assert.equal(exportAddress('chrome'), 'chrome://password-manager/settings');
  assert.equal(exportAddress('edge'), 'edge://wallet/passwords');
  assert.equal(exportAddress('firefox'), 'about:logins');
  assert.match(exportInstruction('chrome'), /click Export passwords\. Autark does the rest\./);
  assert.match(exportInstruction('firefox'), /⋯ › Export logins\. Autark does the rest\./);
  const throwaway = launchCommand('chrome', 'chrome://password-manager/settings', 'win32', 'C:\\temp\\profile');
  assert.deepEqual(throwaway, { file: 'cmd.exe', args: ['/c', 'start', '', 'chrome', '--user-data-dir=C:\\temp\\profile', 'chrome://password-manager/settings'] });
  assert.deepEqual(launchCommand('firefox', 'about:logins', 'linux'), { file: 'firefox', args: ['about:logins'] });
  assert.deepEqual(launchCommand('edge', 'edge://wallet/passwords', 'darwin'), { file: 'open', args: ['-n', '-a', 'Microsoft Edge', '--args', 'edge://wallet/passwords'] });
});
