// 01.12.2026: removing Autark takes the connected calendars with it (calendar/uninstall.ts and its start
// uninstall-main.ts, which the Windows uninstaller runs): real database files of two companies and every kind of copy, in
// folders with spaces; everything else stays.
// Owns: checks of that cleanup. Never: a real data folder.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { SourcesRepo } from '../../../src/runtime/calendar/sources/repo.ts';
import { removeCalendarData } from '../../../src/runtime/calendar/uninstall.ts';
import { LOCAL_SOURCE_ID, type CalendarEvent } from '../../../src/shared/model/calendar.ts';

const TOKEN = 'outlook-refresh-token-cipher-7f3a';
const OTHER = 'another-secret-cipher-91bc';
const MAIN = fileURLToPath(new URL('../../../src/runtime/calendar/uninstall-main.ts', import.meta.url));

/** A database as the app leaves it: an own appointment and another secret; with `connected`, two connected calendars. */
function database(file: string, connected = true): string {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Db(file);
  migrate(db);
  const events = new CalendarRepo(db);
  const event = (id: string, sourceId: string) => events.insert({ id, ownerId: 'human', kind: 'event', title: id, startAt: 1000, endAt: 2000, sourceId,
    setBy: 'person', state: 'planned', createdBy: 'human', rev: 1, createdAt: 1, updatedAt: 1 } as CalendarEvent);
  const secret = (id: string, cipher: string) => db.run('INSERT INTO secrets (id, label, kind, cipher, created_at) VALUES (?, ?, ?, ?, ?)', [id, id, 'api_key', Buffer.from(cipher), 1]);
  secret('sec_other', OTHER);
  event('cev_own', LOCAL_SOURCE_ID);
  new KvRepo(db).set('other', 'kept', 1, 1);
  if (connected) {
    const sources = new SourcesRepo(db);
    secret('sec_ms', TOKEN);
    sources.insert({ id: 'cal_ms', ownerId: 'human', kind: 'microsoft', label: 'Outlook', visible: true, writable: true, secretId: 'sec_ms', status: 'ok', createdAt: 1 });
    sources.insert({ id: 'cal_ics', ownerId: 'human', kind: 'ics', label: 'Holidays', visible: true, writable: false, status: 'ok', createdAt: 2 });
    new KvRepo(db).set('calendar-sources', 'cal_ms', { address: 'robin@example.com' }, 1);
    event('cev_ms', 'cal_ms');
  }
  db.close();
  return file;
}

function contents(file: string) {
  const db = new Db(file);
  try {
    const list = (sql: string) => db.all<{ id: string }>(sql).map((row) => row.id).sort();
    return {
      sources: list('SELECT id FROM calendar_sources'), events: list('SELECT id FROM calendar_events'), secrets: list('SELECT id FROM secrets'),
      state: list(`SELECT ns AS id FROM kv WHERE ns IN ('calendar-sources', 'other')`),
    };
  } finally { db.close(); }
}

const CLEAN = { sources: [], events: ['cev_own'], secrets: ['sec_other'], state: ['other'] };
const FULL = { sources: ['cal_ics', 'cal_ms'], events: ['cev_ms', 'cev_own'], secrets: ['sec_ms', 'sec_other'], state: ['calendar-sources', 'other'] };
/** Whether the bytes are anywhere in the database file or its log. */
const holds = (file: string, bytes: string) => [file, `${file}-wal`].some((one) => existsSync(one) && readFileSync(one).includes(bytes));

function folders(t: TestContext) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'autark uninstall '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const first = path.join(root, 'App Data', 'Autark');
  return { root, first, second: path.join(`${first} Companies`, 'company-2') };
}

test('the connected calendars leave every company and every copy of its database; everything else stays', (t) => {
  const { root, first, second } = folders(t);
  const cleaned = [
    path.join(first, 'workforce.db'),
    path.join(first, 'backups', 'pre-upgrade', 'workforce-0.3.25.db'),
    path.join(first, 'backups', '2026-11-30 12-00', 'workforce.db'),
    path.join(first, 'exports', 'my export', 'workforce.db'),
    path.join(first, 'before-restore-20261129', 'workforce.db'),
    path.join(first, 'before-repair-20261128', 'workforce.db'),
    path.join(second, 'workforce.db'),
  ].map((file) => database(file));
  const without = database(path.join(second, 'backups', 'old', 'workforce.db'), false);
  // not a database of Autark's: another folder, another name, and what a link or junction points to
  const outside = database(path.join(root, 'elsewhere', 'workforce.db'));
  const kept = [database(path.join(first, 'projects', 'workforce.db')), database(path.join(first, 'backups', 'mine', 'notes.db')), outside];
  symlinkSync(path.dirname(outside), path.join(first, 'backups', 'linked'), 'junction');
  assert.ok(holds(cleaned[0]!, TOKEN));

  assert.deepEqual(removeCalendarData(first), { cleaned: 7, sources: 14, events: 7, failed: [] });

  for (const file of cleaned) {
    assert.deepEqual(contents(file), CLEAN, file);
    assert.equal(holds(file, TOKEN), false, `the sign-in's bytes are overwritten: ${file}`);
    assert.ok(holds(file, OTHER), file);
  }
  assert.deepEqual(contents(without), CLEAN);
  for (const file of kept) assert.deepEqual(contents(file), FULL, file);
  assert.deepEqual(removeCalendarData(first), { cleaned: 0, sources: 0, events: 0, failed: [] }, 'a second run finds nothing');
});

test('a database that cannot be cleaned is named and the others still lose theirs; no data folder is nothing to do', (t) => {
  const { root, first } = folders(t);
  assert.deepEqual(removeCalendarData(path.join(root, 'never there')), { cleaned: 0, sources: 0, events: 0, failed: [] });
  const live = database(path.join(first, 'workforce.db'));
  const damaged = path.join(first, 'backups', 'broken', 'workforce.db');
  mkdirSync(path.dirname(damaged), { recursive: true });
  writeFileSync(damaged, 'this is no database '.repeat(300));
  assert.deepEqual(removeCalendarData(first), { cleaned: 1, sources: 2, events: 1, failed: [damaged] });
  assert.deepEqual(contents(live), CLEAN);
});

test('the uninstaller\'s start: one absolute folder, a summary without any value, the exit code says whether all is clean', (t) => {
  const { first } = folders(t);
  const live = database(path.join(first, 'workforce.db'));
  const run = (...args: string[]) => spawnSync(process.execPath, [MAIN, ...args], { encoding: 'utf8', timeout: 60_000 });
  for (const args of [[], ['relative folder']]) assert.equal(run(...args).status, 2, `refused: ${args.join(' ') || 'nothing'}`);
  assert.deepEqual(contents(live), FULL);
  const done = run(first);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /Connected calendars removed: 2 with 1 events, from 1 databases\./);
  assert.doesNotMatch(done.stdout + done.stderr, /robin|Outlook|cipher/);
  assert.deepEqual(contents(live), CLEAN);
  const damaged = path.join(first, 'exports', 'broken', 'workforce.db');
  mkdirSync(path.dirname(damaged), { recursive: true });
  writeFileSync(damaged, 'this is no database '.repeat(300));
  const failed = run(first);
  assert.equal(failed.status, 1);
  assert.ok(failed.stderr.includes(`Not cleaned: ${damaged}`), failed.stderr);
});
