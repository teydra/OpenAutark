// "Import from browsers", never a password file left behind without a word (0.3.55; Sara's real runs on 0.3.54): an export saved in
// Music, Pictures, Videos or the home folder is found; after Cancel, a time-out or a crash the file is named, found by its content,
// and imported-and-deleted or deleted; the person's own choice of a file works the same. Fixtures are temp folders, Firefox is the
// guided browser, nothing real is read. Owns: these assertions only. Never: a real browser, folder or password.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { forgetRecent } from '../../../src/runtime/secrets/browser-export-guided.ts';
import { clearExportMarker, exportOfferedUntil, exportStartedAt, markExportStarted } from '../../../src/runtime/secrets/export-marker.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { registerBrowserImport } from '../../../src/runtime/rpc/handlers/browser-import.ts';

const CHROME = (user: string, pass: string) => `name,url,username,password,note\nexample.test,https://example.test/,${user},${pass},\n`;
const FIREFOX = (user: string, pass: string) => `url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\nhttps://example.test,${user},${pass},,,{g},1,1,1\n`;

interface Folders { downloads: string; documents: string; desktop: string; more?: string[] }
type Answer = { refused?: Array<{ path: string; line: string }>; outcome?: string; file?: { path: string; kept: boolean }; left?: string[]; results?: Array<{ added: number }>; files?: Array<{ path: string; kept: boolean }> };

/** The export RPCs against temp folders: Firefox is the guided browser; `launch` is the person clicking in the browser; `stop` is the window closing. */
function rig(base: string, folders: Folders | undefined, launch: () => void) {
  const home = path.join(base, 'home');
  mkdirSync(path.join(home, '.mozilla', 'firefox'), { recursive: true });
  writeFileSync(path.join(home, '.mozilla', 'firefox', 'profiles.ini'), '[Profile0]\n');
  const db = new Db(':memory:');
  migrate(db);
  const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8') };
  const secrets = new SecretVault({ db, host, clock: new ManualClock() });
  const temp = path.join(base, 'tmp');
  const front: string[] = [];
  const table = new HandlerTable();
  registerBrowserImport(table, () => ({ home, platform: 'linux', tmp: path.join(temp, 'browser-import'), launch: async () => { setTimeout(launch, 20); } }));
  const stop = new AbortController();
  const ctx = {
    scope: { kind: 'owner', person: true }, extras: {}, topics: new Set(), signal: stop.signal,
    services: { paths: { temp }, secrets, clock: new ManualClock(), org: { list: () => [] }, host: { ...(folders ? { userFolders: async () => folders } : {}), showWindow: async () => { front.push('front'); } } },
  } as never;
  const call = (method: string, params?: unknown) => Promise.resolve(table.get(method)!.handler(params as never, ctx)) as Promise<Answer>;
  return { call, front, temp, home, stop, secrets };
}

function bases(): { base: string; dir: (name: string) => string; done: () => void } {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-test-left-'));
  return { base, dir: (name) => { const dir = path.join(base, name); mkdirSync(dir, { recursive: true }); return dir; }, done: () => rmSync(base, { recursive: true, force: true }) };
}

test('an export saved in Music, Pictures, Videos or the home folder is found, imported and deleted – not only in Downloads, Documents and the Desktop (Sara: Music, Linux: Home)', async () => {
  for (const place of ['Music', 'Pictures', 'Videos', 'home']) {
    const t = bases();
    try {
      const folders: Folders = { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop: t.dir('Desktop'), more: ['Music', 'Pictures', 'Videos', 'home'].map((name) => t.dir(name)) };
      const file = path.join(t.base, place, 'Passwörter.csv');
      const r = rig(t.base, folders, () => writeFileSync(file, FIREFOX('probe-user', `p-${place}`)));
      const timer = setTimeout(() => r.stop.abort(), 3000); // a folder nobody watches ends here, not after ten minutes
      const answer = await r.call('secrets.browserExport', { id: 'firefox' });
      clearTimeout(timer);
      assert.deepEqual([answer.outcome, answer.file], ['imported', { path: file, kept: false }], place);
      assert.equal(existsSync(file), false, `${place}: the password file is gone`);
      assert.equal(exportStartedAt(r.temp), undefined, `${place}: a clean end leaves no marker`);
      assert.equal(r.front.length, 1, `${place}: Autark comes to the front after the import`);
    } finally { t.done(); }
  }
});

test("without the app's folders (headless) the home folder is watched too", async () => {
  const t = bases();
  try {
    const file = path.join(t.base, 'home', 'logins.csv');
    const r = rig(t.base, undefined, () => writeFileSync(file, FIREFOX('u', 'p-home')));
    const timer = setTimeout(() => r.stop.abort(), 3000);
    assert.equal((await r.call('secrets.browserExport', { id: 'firefox' })).outcome, 'imported');
    clearTimeout(timer);
    assert.equal(existsSync(file), false);
  } finally { t.done(); }
});

test('Cancel with the file in another folder: it is named, "Import and delete" takes it and the marker goes (never a silent plaintext file)', async () => {
  const t = bases();
  try {
    const music = t.dir('Music');
    const folders: Folders = { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop: t.dir('Desktop'), more: [music] };
    const file = path.join(music, 'x.csv');
    const r = rig(t.base, folders, () => { writeFileSync(file, CHROME('probe-user', 'p-left')); setTimeout(() => void r.call('secrets.browserCancel'), 60); });
    // a Chrome file while Firefox was chosen: not imported by the wait, so it is a leftover that the answer names
    assert.deepEqual(await r.call('secrets.browserExport', { id: 'firefox' }), { outcome: 'cancelled', left: [file] });
    assert.ok(exportStartedAt(r.temp) !== undefined, 'a file is still there: the marker stays');
    const taken = await r.call('secrets.browserTake');
    assert.deepEqual([taken.results?.map((one) => one.added), taken.files, taken.left], [[1], [{ path: file, kept: false }], undefined]);
    assert.equal(existsSync(file), false);
    assert.equal(exportStartedAt(r.temp), undefined, 'nothing is left: the marker is gone');
    assert.deepEqual(await r.call('secrets.browserTake'), { results: [], files: [] }, 'a second tap has nothing to take');
  } finally { t.done(); }
});

test("after a crash: the marker finds the password file by its content, in any of the person's folders, newer than the click – and nothing else", async () => {
  const t = bases();
  try {
    const pictures = t.dir('Pictures');
    const folders: Folders = { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop: t.dir('Desktop'), more: [pictures, t.dir('Music')] };
    const r = rig(t.base, folders, () => undefined);
    const since = Date.now() - 60_000;
    const older = path.join(folders.documents, 'older.csv'); // written before the click: not ours
    const report = path.join(folders.downloads, 'report.csv'); // not a password export
    const left = path.join(pictures, 'Chrome-Passwörter.csv');
    for (const [file, text] of [[older, CHROME('u', 'p-older')], [report, 'a,b\n1,2\n'], [left, CHROME('u', 'p-crash')]] as const) writeFileSync(file, text);
    utimesSync(older, new Date(since - 5000), new Date(since - 5000));
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [] }, 'no marker: Autark looks nowhere');
    markExportStarted(r.temp, since); // what a crash during an export leaves behind
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [left] });
    assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [left], left: [] });
    assert.deepEqual([existsSync(left), existsSync(older), existsSync(report)], [false, true, true], 'only the password file went');
    assert.equal(exportStartedAt(r.temp), undefined);
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [] });
  } finally { t.done(); }
});

test('after a crash "Import and delete" imports the leftover and deletes it; a marker with nothing behind it is cleaned up', async () => {
  const t = bases();
  try {
    const desktop = t.dir('Desktop');
    const r = rig(t.base, { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop }, () => undefined);
    markExportStarted(r.temp, Date.now() - 1000);
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [] });
    assert.equal(exportStartedAt(r.temp), undefined, 'no file: the marker is removed');
    const file = path.join(desktop, 'meine-daten.csv');
    markExportStarted(r.temp, Date.now() - 1000);
    writeFileSync(file, FIREFOX('probe-user', 'p-crash-2'));
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [file] });
    const taken = await r.call('secrets.browserTake');
    assert.deepEqual([taken.results?.map((one) => one.added), taken.files], [[1], [{ path: file, kept: false }]]);
    assert.equal(existsSync(file), false);
    assert.equal(exportStartedAt(r.temp), undefined);
  } finally { t.done(); }
});

test('the file the person chose is imported by its content, whatever its name or folder, and deleted; anything else is refused and left alone', async () => {
  const t = bases();
  try {
    const r = rig(t.base, undefined, () => undefined);
    const odd = path.join(t.dir('Somewhere else'), 'my-stuff.txt');
    writeFileSync(odd, CHROME('probe-user', 'p-chosen'));
    const taken = await r.call('secrets.browserTake', { path: odd });
    assert.deepEqual([taken.results?.map((one) => one.added), taken.files], [[1], [{ path: odd, kept: false }]]);
    assert.equal(existsSync(odd), false);
    const notes = path.join(t.base, 'notes.csv');
    writeFileSync(notes, 'a,b\n1,2\n');
    await assert.rejects(r.call('secrets.browserTake', { path: notes }), /not a password export/);
    assert.ok(existsSync(notes), 'a file that is no password export is never touched');
    await assert.rejects(r.call('secrets.browserTake', { path: 'relative/export.csv' }), /full path/);
    await assert.rejects(r.call('secrets.browserTake', { path: path.join(t.base, 'missing.csv') }), /not a password export/);
  } finally { t.done(); }
});

test('while the export waits a marker stands, so a crash then is found; the wait ending cleanly removes it', async () => {
  const t = bases();
  try {
    const downloads = t.dir('Downloads');
    const file = path.join(downloads, 'a.csv');
    let during: number | undefined;
    const r = rig(t.base, { downloads, documents: t.dir('Documents'), desktop: t.dir('Desktop') }, () => { during = exportStartedAt(r.temp); writeFileSync(file, FIREFOX('u', 'p-marker')); });
    assert.equal((await r.call('secrets.browserExport', { id: 'firefox' })).outcome, 'imported');
    assert.ok(during !== undefined && during <= Date.now(), 'the click was written down');
    assert.equal(exportStartedAt(r.temp), undefined);
    assert.deepEqual(readdirSync(r.temp).filter((name) => name.includes('export')), [], 'the marker file is gone');
    clearExportMarker(r.temp); // clearing what is not there is fine
  } finally { t.done(); }
});

test('a second Export keeps the first click\'s time: a file saved between the two is still named, and the marker stays', async () => {
  const t = bases();
  try {
    const downloads = t.dir('Downloads');
    const between = path.join(downloads, 'between.csv'); // the person's Chrome export, saved while the first click still waits
    const own = path.join(downloads, 'own.csv');
    let clicks = 0;
    let second: Promise<Answer> | undefined;
    const r = rig(t.base, { downloads, documents: t.dir('Documents'), desktop: t.dir('Desktop') }, () => {
      clicks += 1;
      if (clicks === 2) { writeFileSync(own, FIREFOX('u', 'p-second')); return; }
      writeFileSync(between, CHROME('u', 'p-between'));
      setTimeout(() => { second = r.call('secrets.browserExport', { id: 'firefox' }); }, 50);
    });
    assert.equal((await r.call('secrets.browserExport', { id: 'firefox' })).outcome, 'cancelled', 'the second click ends the first wait');
    const done = await second!;
    assert.deepEqual([done.outcome, done.left], ['imported', [between]]);
    assert.ok(exportStartedAt(r.temp) !== undefined, 'a password file is left: the marker stays');
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [between] });
  } finally { t.done(); }
});

test('a crash and a weekend off: the file is still named; a CSV saved more than a day after the last click is not offered', async () => {
  const t = bases();
  try {
    const downloads = t.dir('Downloads');
    const r = rig(t.base, { downloads, documents: t.dir('Documents'), desktop: t.dir('Desktop') }, () => undefined);
    const threeDays = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    const click = threeDays.getTime() - 60_000;
    markExportStarted(r.temp, click);
    utimesSync(path.join(r.temp, 'browser-export-since.json'), threeDays, threeDays);
    const left = path.join(downloads, 'logins.csv');
    writeFileSync(left, FIREFOX('u', 'p-weekend'));
    utimesSync(left, threeDays, threeDays);
    writeFileSync(path.join(downloads, 'my-backup.csv'), CHROME('u', 'p-backup')); // saved today
    assert.equal(exportStartedAt(r.temp), click);
    assert.ok(exportOfferedUntil(r.temp) < Date.now());
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [left] });
    assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [left], left: [] });
    assert.ok(existsSync(path.join(downloads, 'my-backup.csv')));
    assert.equal(exportStartedAt(r.temp), undefined);
  } finally { t.done(); }
});

test('a later export cannot offer a backup saved between separate export windows', async () => {
  const t = bases();
  try {
    const downloads = t.dir('Downloads');
    const r = rig(t.base, { downloads, documents: t.dir('Documents'), desktop: t.dir('Desktop') }, () => undefined);
    const old = new Date(Date.now() - 3 * 24 * 60 * 60_000);
    markExportStarted(r.temp, old.getTime());
    utimesSync(path.join(r.temp, 'browser-export-since.json'), old, old);
    const backup = path.join(downloads, 'backup.csv');
    writeFileSync(backup, CHROME('u', 'p-backup'));
    const between = new Date(Date.now() - 60_000);
    utimesSync(backup, between, between);
    markExportStarted(r.temp, Date.now());
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [] });
    assert.ok(existsSync(backup));
  } finally { t.done(); }
});

test('"Import and delete" goes past a file it cannot read, in either order: the good one is imported, both are reported', async () => {
  for (const unreadNewer of [true, false]) {
    const t = bases();
    try {
      const desktop = t.dir('Desktop');
      const r = rig(t.base, { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop }, () => undefined);
      markExportStarted(r.temp, Date.now() - 60_000);
      const big = path.join(desktop, 'big.csv');
      const good = path.join(desktop, 'good.csv');
      writeFileSync(big, CHROME('u', 'p-big'));
      truncateSync(big, 6 * 1024 * 1024);
      writeFileSync(good, CHROME('u', 'p-good'));
      const older = new Date(Date.now() - 30_000);
      utimesSync(unreadNewer ? good : big, older, older);
      assert.equal((await r.call('secrets.browserLeft')).left?.length, 2);
      const done = await r.call('secrets.browserTake');
      assert.deepEqual([done.results?.map((one) => one.added), done.files?.map((one) => one.path), done.refused?.map((one) => one.path), done.left], [[1], [good], [big], [big]], `unreadable newer: ${unreadNewer}`);
      assert.match(done.refused![0].line, /could not read the password file/);
      assert.ok(existsSync(big) && !existsSync(good));
    } finally { t.done(); }
  }
});

test('an over-limit guided export ends the wait and is never offered for cleanup', async () => {
  const t = bases();
  try {
    const downloads = t.dir('Downloads');
    const big = path.join(downloads, 'all.csv');
    const csv = FIREFOX('u', 'p-row') + 'https://example.test,u,p-row,,,{g},1,1,1\n'.repeat(10_000);
    const r = rig(t.base, { downloads, documents: t.dir('Documents'), desktop: t.dir('Desktop') }, () => {
      writeFileSync(big, csv);
    });
    const alone = await r.call('secrets.browserExport', { id: 'firefox' });
    assert.deepEqual([alone.outcome, alone.refused?.map((one) => one.path), alone.left], ['unreadable', [big], undefined]);
    assert.match(alone.refused![0].line, /10,001 saved logins.*Nothing was imported.*Split/);
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [] });
    assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [], left: [] });
    assert.equal(readFileSync(big, 'utf8'), csv);
    assert.equal(r.secrets.list().length, 0);
  } finally { t.done(); }
});

test('rescans offer only the other leftover for deletion after a guided or chosen CSV exceeds the login limit', async () => {
  for (const guided of [true, false]) {
    const t = bases();
    try {
      const downloads = t.dir('Downloads');
      const original = path.join(downloads, 'original.csv');
      const other = path.join(downloads, 'other.csv');
      const csv = FIREFOX('u', 'p-row') + 'https://example.test,u,p-row,,,{g},1,1,1\n'.repeat(10_000);
      const write = () => {
        writeFileSync(other, CHROME('other', 'p-other'));
        writeFileSync(original, csv);
      };
      const r = rig(t.base, { downloads, documents: t.dir('Documents'), desktop: t.dir('Desktop') }, write);
      if (guided) {
        const answer = await r.call('secrets.browserExport', { id: 'firefox' });
        assert.deepEqual([answer.outcome, answer.refused?.map((one) => one.path), answer.left], ['unreadable', [original], [other]]);
      } else {
        markExportStarted(r.temp, Date.now() - 1000);
        write();
        assert.equal((await r.call('secrets.browserLeft')).left?.length, 2);
        await assert.rejects(r.call('secrets.browserTake', { path: original }), /10,001 saved logins/);
      }
      const before = statSync(original);
      for (let scan = 0; scan < 2; scan++) {
        assert.ok(exportStartedAt(r.temp) !== undefined);
        assert.deepEqual(await r.call('secrets.browserLeft'), { left: [other] });
        assert.equal(readFileSync(original, 'utf8'), csv);
      }
      assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [other], left: [] });
      assert.equal(existsSync(other), false);
      assert.equal(exportStartedAt(r.temp), undefined);
      assert.deepEqual(await r.call('secrets.browserLeft'), { left: [] });
      assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [], left: [] });
      const after = statSync(original);
      assert.deepEqual([after.dev, after.ino, after.mtimeMs], [before.dev, before.ino, before.mtimeMs]);
      assert.equal(readFileSync(original, 'utf8'), csv);
      assert.equal(r.secrets.list().length, 0);
    } finally { t.done(); }
  }
});

test('a password export too large to read is called a password file, with its path, and stays until the person deletes it – also when it is left behind', async () => {
  const t = bases();
  try {
    const desktop = t.dir('Desktop');
    const r = rig(t.base, { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop }, () => undefined);
    const big = path.join(desktop, 'big.csv');
    const write = () => { writeFileSync(big, CHROME('u', 'p-big')); truncateSync(big, 6 * 1024 * 1024); };
    const unread = (error: Error) => error.message.startsWith(`Autark could not read the password file ${big} `) && /delete it yourself/.test(error.message);
    write();
    await assert.rejects(r.call('secrets.browserTake', { path: big }), unread);
    assert.ok(existsSync(big));
    markExportStarted(r.temp, Date.now() - 1000);
    write();
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [big] }, 'a too large export is a password file left behind too');
    await assert.rejects(r.call('secrets.browserTake'), unread);
    assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [big], left: [] });
    assert.equal(existsSync(big), false);
  } finally { t.done(); }
});

test('an export with more than 10,000 logins is never cut: nothing is imported, the file stays and its path is said', async () => {
  const t = bases();
  try {
    const desktop = t.dir('Desktop');
    const r = rig(t.base, { downloads: t.dir('Downloads'), documents: t.dir('Documents'), desktop }, () => undefined);
    const file = path.join(desktop, 'Chrome Passwords.csv');
    const csv = CHROME('u', 'p-row') + 'example.test,https://example.test/,u,p-row,\n'.repeat(12_344);
    writeFileSync(file, csv);
    const before = statSync(file);
    await assert.rejects(r.call('secrets.browserTake', { path: file }), (error: Error) =>
      error.message.includes(file) && /12,345 saved logins.*Nothing was imported.*unchanged.*Split.*10,000/.test(error.message));
    assert.equal(r.secrets.list().length, 0, 'no first 10,000 either');
    markExportStarted(r.temp, Date.now() - 1000);
    assert.deepEqual(await r.call('secrets.browserLeft'), { left: [file] });
    const only = await r.call('secrets.browserTake');
    assert.deepEqual([only.results, only.files, only.left], [[], [], undefined]);
    assert.match(only.refused![0].line, /12,345 saved logins.*Split/);
    assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [], left: [] });
    markExportStarted(r.temp, Date.now() - 5000);
    const good = path.join(desktop, 'good.csv');
    writeFileSync(good, CHROME('good', 'p-good'));
    assert.equal((await r.call('secrets.browserLeft')).left?.length, 2);
    const batch = await r.call('secrets.browserTake');
    assert.deepEqual([batch.results?.map((one) => one.added), batch.files, batch.left], [[1], [{ path: good, kept: false }], undefined]);
    assert.match(batch.refused![0].line, /12,345 saved logins.*Split/);
    assert.equal(r.secrets.groups().length, 1);
    assert.deepEqual(await r.call('secrets.browserDeleteLeft'), { deleted: [], left: [] });
    const after = statSync(file);
    assert.deepEqual([after.dev, after.ino, after.mtimeMs], [before.dev, before.ino, before.mtimeMs]);
    assert.deepEqual(readdirSync(desktop), ['Chrome Passwords.csv']);
    assert.equal(readFileSync(file, 'utf8'), csv);
  } finally { t.done(); }
});

test("Windows: the deleted export's shortcut in Recent goes too – only that name", () => {
  const t = bases();
  try {
    const recent = t.dir('Recent');
    for (const name of ['Chrome-Passwörter.csv.lnk', 'other.csv.lnk']) writeFileSync(path.join(recent, name), 'x');
    forgetRecent(path.join('C:', 'Users', 'a', 'Music', 'Chrome-Passwörter.csv'), recent);
    assert.deepEqual(readdirSync(recent), ['other.csv.lnk']);
    forgetRecent('whatever.csv', recent); // not there: fine
    forgetRecent('whatever.csv', undefined); // not Windows: nothing to do
  } finally { t.done(); }
});

// The two calls a test cannot see on a real disk (no fs seam): the zeros are synced before the handle closes, else they may never leave
// the cache; and the delete tries again for a moment, because Defender holds a new file. Read from the source.
test('the wipe syncs the zeros before it closes the file, and the delete retries a file Defender holds', () => {
  const source = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'runtime', 'secrets', 'browser-export-guided.ts'), 'utf8');
  assert.match(source, /writeSync\(fd[^\n]*\n\s*fsyncSync\(fd\);\n\s*\} finally \{ closeSync\(fd\); \}/);
  assert.match(source, /rmSync\(file, \{ force: true, maxRetries: 5, retryDelay: 200 \}\)/);
});
