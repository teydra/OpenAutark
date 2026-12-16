// "Bring back all my old data" (08.12.2026, bridge for profiles 0.3.29–0.3.38 set aside): one rule says whether a set-aside
// folder opens now (host/aside-profile.ts openableAside); the choice stages the same one-use token as Start fresh; the next
// start sets the current folder aside the usual way (asideName, its note) and renames the old one back – checked again
// right before, so a folder that no longer opens moves nothing and the note carries one line for the to-do.

import '../db/synthetic-replacement.ts';
import { assertDisabled, windows } from '../db/replacement-refusal.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openableAside } from '../../../src/host/aside-profile.ts';
import { afterFreshStartArgs, applyFreshStart, FRESH_FLAG, moveAsideOldProfile, stageBringBack } from '../../../src/main/old-profile.ts';
import { MIN_UPGRADE_SCHEMA, OLD_PROFILE_FILE, parseOldProfileNote, type OldProfileNote } from '../../../src/shared/model/old-profile.ts';
import { SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { openDatabase, storedSchema } from '../../../src/runtime/db/upgrade.ts';
import { writeOldProfile } from '../repair/old-profile.ts';

const VERSION = '0.3.40';
const NOW = Date.UTC(2026, 11, 8, 22, 0, 0);

function assertBringBackDisabled(data: string) {
  assertDisabled(path.dirname(data), () => stageBringBack(data, VERSION, SCHEMA_VERSION));
  assert.deepEqual(tokens(data), []);
}

function temp(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-old-profile-restore-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** A folder with a workforce.db at `schema` and one file beside it. */
function folder(dir: string, schema: number, marker: string): void {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'workforce.db'));
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  db.prepare(`INSERT INTO meta (key, value) VALUES ('schema', ?)`).run(String(schema));
  db.close();
  writeFileSync(path.join(dir, 'which.txt'), marker);
}

/** The fresh profile a 0.3.29–0.3.38 start left: its own data and the note naming the set-aside folder. */
function freshWithNote(data: string, old: string, extra: Partial<OldProfileNote> = {}): void {
  folder(data, SCHEMA_VERSION, 'fresh');
  writeFileSync(path.join(data, OLD_PROFILE_FILE), JSON.stringify({ reason: 'older_schema', schema: 102, path: old, at: NOW - 86_400_000, ...extra }));
}

const note = (dir: string) => parseOldProfileNote(readFileSync(path.join(dir, OLD_PROFILE_FILE), 'utf8'));
const tokens = (dir: string) => readdirSync(dir).filter((name) => name.startsWith('.repair-fresh-'));

test('one rule says whether a set-aside folder opens now', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Company');
  mkdirSync(data);
  const at = (name: string) => path.join(parent, name);
  folder(at('ok'), MIN_UPGRADE_SCHEMA + 11, 'old');
  assert.equal(openableAside(data, at('ok'), SCHEMA_VERSION), true, 'schema 102-like: opens');
  folder(at('floor'), MIN_UPGRADE_SCHEMA, 'old');
  assert.equal(openableAside(data, at('floor'), SCHEMA_VERSION), true, 'the floor itself opens');
  folder(at('same'), SCHEMA_VERSION, 'old');
  assert.equal(openableAside(data, at('same'), SCHEMA_VERSION), true, 'this app\'s own schema opens');
  mkdirSync(at('nodb'));
  writeFileSync(path.join(at('nodb'), 'settings.json'), '{}');
  assert.equal(openableAside(data, at('nodb'), SCHEMA_VERSION), false, 'no database');
  folder(at('old'), MIN_UPGRADE_SCHEMA - 1, 'old');
  assert.equal(openableAside(data, at('old'), SCHEMA_VERSION), false, 'schema too old');
  folder(at('newer'), SCHEMA_VERSION + 1, 'old');
  assert.equal(openableAside(data, at('newer'), SCHEMA_VERSION), false, 'schema newer than this app');
  assert.equal(openableAside(data, at('gone'), SCHEMA_VERSION), false, 'folder gone');
  writeFileSync(path.join(parent, 'broken-file'), 'x');
  assert.equal(openableAside(data, path.join(parent, 'broken-file'), SCHEMA_VERSION), false, 'a file, not a folder');
  const elsewhere = path.join(parent, 'deeper', 'ok');
  folder(elsewhere, MIN_UPGRADE_SCHEMA + 11, 'old');
  assert.equal(openableAside(data, elsewhere, SCHEMA_VERSION), false, 'only a folder beside the data folder');
  assert.equal(openableAside(data, data, SCHEMA_VERSION), false, 'never the data folder itself');
});

test('the choice stages a one-use token in the data folder, as Start fresh does', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Company');
  freshWithNote(data, path.join(parent, 'Company-old-2026-12-01T10-00-00'));
  if (windows) return assertBringBackDisabled(data);
  const token = stageBringBack(data, VERSION, SCHEMA_VERSION);
  assert.match(token, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.deepEqual(tokens(data), [`.repair-fresh-${token}.json`]);
  const request = JSON.parse(readFileSync(path.join(data, `.repair-fresh-${token}.json`), 'utf8'));
  assert.equal(request.restore, true);
  assert.equal(request.appSchema, SCHEMA_VERSION);
  assert.equal(request.version, VERSION);
  assert.equal(request.path, undefined, 'no path in the request: the note names the folder');
});

test('the start brings the old folder back under the profile name and sets the current one aside the usual way', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Company');
  const old = path.join(parent, 'Company-old-2026-12-01T10-00-00');
  writeOldProfile(old); // real data of an older schema, with its team, chat and to-do
  const oldTables = readdirSync(old).sort();
  freshWithNote(data, old);
  writeFileSync(path.join(data, 'new-work.md'), 'Done since the fresh start.\n');
  if (windows) return assertBringBackDisabled(data);
  const token = stageBringBack(data, VERSION, SCHEMA_VERSION);
  assert.equal(applyFreshStart({ dataDir: data, version: '0.3.39', now: () => NOW }, token).kind, 'failed', 'another version may not use it');
  const second = stageBringBack(data, VERSION, SCHEMA_VERSION);
  const result = applyFreshStart({ dataDir: data, version: VERSION, now: () => NOW }, second);
  assert.equal(result.kind, 'moved');
  if (result.kind !== 'moved') return;
  assert.equal(path.basename(result.aside), 'Company-old-2026-12-08T22-00-00', 'the same "<name>-old-<time>" name every set-aside gets');
  assert.deepEqual(readdirSync(parent).sort(), ['.Company-old-2026-12-01T10-00-00.workforce-lock', '.Company-old-2026-12-08T22-00-00.workforce-lock', '.Company.workforce-lock', 'Company', 'Company-old-2026-12-08T22-00-00'], 'the old folder took the profile name');
  assert.equal(readFileSync(path.join(result.aside, 'which.txt'), 'utf8'), 'fresh', 'the newer work is kept aside');
  assert.ok(existsSync(path.join(result.aside, 'new-work.md')));
  assert.deepEqual(tokens(result.aside), [`.repair-fresh-${token}.json`], 'the used token is gone; the refused one stays, as with Start fresh, and expires');
  assert.deepEqual(readdirSync(data).filter((name) => name !== OLD_PROFILE_FILE && name !== 'logs').sort(), oldTables, 'the old folder as it was, plus its note');
  assert.match(readFileSync(path.join(data, 'logs', 'main.log'), 'utf8'), /old profile brought back .*Company-old-2026-12-08T22-00-00 – nothing deleted/);
  assert.deepEqual(note(data), { reason: 'restored', schema: SCHEMA_VERSION, path: result.aside, at: NOW }, 'the note points at the newer folder, as every set-aside does');
  assert.equal(note(data)?.restoreOffered, undefined, 'switching back is the same choice again');
  assert.equal(applyFreshStart({ dataDir: data, version: VERSION, now: () => NOW }, second).kind, 'failed', 'a used token does nothing');
  // The normal start then opens it: the migration chain (with its safety copy) updates the old data.
  const db = openDatabase({ file: path.join(data, 'workforce.db'), dataDir: data, version: VERSION });
  try { assert.equal(storedSchema(db), SCHEMA_VERSION); } finally { db.close(); }
});

test('a Keychain relaunch after a successful restore keeps the company and does not replay the repair', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Company');
  const old = path.join(parent, 'Company-old-2026-12-01T10-00-00');
  folder(old, SCHEMA_VERSION, 'restored');
  freshWithNote(data, old);
  const input = { dataDir: data, version: VERSION, now: () => NOW };
  if (windows) {
    assertBringBackDisabled(data);
    assert.deepEqual(afterFreshStartArgs(['Autark', '--company=T123', FRESH_FLAG + 'old', '--restarted']), ['--company=T123', '--restarted']);
    return;
  }
  const token = stageBringBack(data, VERSION, SCHEMA_VERSION);
  const argv = ['/Applications/Autark.app/Contents/MacOS/Autark', '--company=T123', FRESH_FLAG + token, '--restarted'];
  assert.equal(applyFreshStart(input, token).kind, 'moved');
  const args = afterFreshStartArgs(argv);
  assert.deepEqual(args, ['--company=T123', '--restarted']);
  const request = args.find(arg => arg.startsWith(FRESH_FLAG));
  assert.equal(request ? applyFreshStart(input, request.slice(FRESH_FLAG.length)).kind : moveAsideOldProfile(input).kind, 'none');
  assert.equal(readFileSync(path.join(data, 'which.txt'), 'utf8'), 'restored');
});

test('a folder that no longer opens moves nothing: the token is used up and the note carries one line for the to-do', (t) => {
  for (const spoil of ['newer', 'gone', 'nodb'] as const) {
    const parent = temp(t);
    const data = path.join(parent, 'Company');
    const old = path.join(parent, 'Company-old-2026-12-01T10-00-00');
    folder(old, spoil === 'newer' ? SCHEMA_VERSION + 1 : 102, 'old');
    freshWithNote(data, old, { restoreOffered: true });
    if (windows) {
      assertBringBackDisabled(data);
      continue;
    }
    const token = stageBringBack(data, VERSION, SCHEMA_VERSION); // offered while it still opened
    if (spoil === 'gone') rmSync(old, { recursive: true });
    if (spoil === 'nodb') rmSync(path.join(old, 'workforce.db'));
    const renames: string[] = [];
    const result = applyFreshStart({ dataDir: data, version: VERSION, now: () => NOW, rename: (from, to) => { renames.push(from); renameSync(from, to); } }, token);
    assert.equal(result.kind, 'failed', spoil);
    if (result.kind === 'failed') {
      assert.equal(result.told, true, 'the to-do says it, no dialog');
      assert.match(result.message, /could not be brought back.*Nothing was moved/);
    }
    assert.deepEqual(renames, [], `${spoil}: nothing renamed`);
    assert.equal(readFileSync(path.join(data, 'which.txt'), 'utf8'), 'fresh');
    assert.deepEqual(tokens(data), [], 'the token is used up');
    const after = note(data);
    assert.equal(after?.path, old);
    assert.equal(after?.restoreOffered, undefined, 'asked again next time');
    assert.match(after?.restoreProblem ?? '', /can no longer open it/);
  }
});

test('a folder that is in use: the current folder is put back and the note says so', (t) => {
  const parent = temp(t);
  const data = path.join(parent, 'Company');
  const old = path.join(parent, 'Company-old-2026-12-01T10-00-00');
  folder(old, 102, 'old');
  freshWithNote(data, old);
  if (windows) return assertBringBackDisabled(data);
  const token = stageBringBack(data, VERSION, SCHEMA_VERSION);
  const result = applyFreshStart({
    dataDir: data, version: VERSION, now: () => NOW, sleep: () => undefined,
    rename: (from, to) => { if (from === old) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); renameSync(from, to); },
  }, token);
  assert.equal(result.kind, 'failed');
  assert.deepEqual(readdirSync(parent).sort(), ['.Company-old-2026-12-01T10-00-00.workforce-lock', '.Company-old-2026-12-08T22-00-00.workforce-lock', '.Company.workforce-lock', 'Company', 'Company-old-2026-12-01T10-00-00']);
  assert.equal(readFileSync(path.join(data, 'which.txt'), 'utf8'), 'fresh');
  assert.equal(readFileSync(path.join(old, 'which.txt'), 'utf8'), 'old');
  assert.match(note(data)?.restoreProblem ?? '', /in use/);
});
