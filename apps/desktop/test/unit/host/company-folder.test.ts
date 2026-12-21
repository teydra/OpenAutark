// 21.12.2026 when a company folder holds a company (src/host/company-folder.ts), on real temp folders: anything besides
// logs\ and the creation mark makes it one at any age; the creation mark "+" writes only while it is young (a company
// in creation); an empty or only-logs folder never, however new (11:03: a helper's log line made a removed company's
// folder young, and a start in those minutes built a new company in it), a missing folder never, an unreadable one
// always (only a sure leftover is one).
// Owns: these assertions only. Never: touches the real data folders.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CREATING_FILE, CREATING_MS, holdsCompany, holdsCompanyAt } from '../../../src/host/company-folder.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-company-folder-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const age = (entries: string[], ms: number) => { const at = new Date(Date.now() - ms); for (const entry of entries) utimesSync(entry, at, at); };

test('the rule: anything besides logs and the mark is a company; the creation mark only while it is young; logs alone or nothing never', () => {
  assert.equal(holdsCompany(['logs', 'settings.json'], Number.POSITIVE_INFINITY), true);
  assert.equal(holdsCompany(['restore-from.json'], Number.POSITIVE_INFINITY), true, 'a staged import');
  assert.equal(holdsCompany([CREATING_FILE, 'Local State'], Number.POSITIVE_INFINITY), true, 'the new app has written its first files');
  assert.equal(holdsCompany([CREATING_FILE], 0), true, 'just made by "+"');
  assert.equal(holdsCompany(['logs', CREATING_FILE], CREATING_MS - 1), true, 'in creation');
  assert.equal(holdsCompany(['logs', CREATING_FILE], CREATING_MS), false, 'a "+" whose app never got going');
  assert.equal(holdsCompany(['logs', 'CREATING.JSON'], 0), true, 'case-insensitive, as on Windows');
  assert.equal(holdsCompany(['logs'], 0), false, 'a log line alone makes no company, however new');
  assert.equal(holdsCompany(['Logs'], 0), false, 'case-insensitive, as on Windows');
  assert.equal(holdsCompany([], 0), false, 'an empty folder without the mark');
});

test('read from a folder: the mark\'s own time, a helper\'s fresh log line is no company, a missing folder is none, a real company stays one at any age', () => {
  const leftover = path.join(tmp, 'company-7');
  mkdirSync(path.join(leftover, 'logs'), { recursive: true });
  writeFileSync(path.join(leftover, 'logs', 'sleeper.log'), 'wake helper started\n');
  assert.equal(holdsCompanyAt(leftover), false, 'made a moment ago by a helper\'s log line: still no company');

  const fresh = path.join(tmp, 'company-9');
  mkdirSync(fresh);
  assert.equal(holdsCompanyAt(fresh), false, 'empty and new, but no mark');
  writeFileSync(path.join(fresh, CREATING_FILE), '{"at":1}\n');
  assert.equal(holdsCompanyAt(fresh), true, 'the mark of "+": a company in creation');
  mkdirSync(path.join(fresh, 'logs'));
  age([path.join(fresh, 'logs'), fresh], 2 * CREATING_MS);
  assert.equal(holdsCompanyAt(fresh), true, 'the mark\'s time decides, not the folder\'s');
  age([path.join(fresh, CREATING_FILE)], 2 * CREATING_MS);
  assert.equal(holdsCompanyAt(fresh), false, 'an old mark and logs only: a leftover');
  assert.equal(holdsCompanyAt(fresh, Date.now() - 2 * CREATING_MS + 1_000), true, 'the clock decides, not the content alone');

  const real = path.join(tmp, 'company-3');
  mkdirSync(path.join(real, 'logs'), { recursive: true });
  writeFileSync(path.join(real, 'workforce.db'), 'db');
  age([path.join(real, 'workforce.db'), path.join(real, 'logs'), real], 365 * 24 * 60 * 60_000);
  assert.equal(holdsCompanyAt(real), true);

  assert.equal(holdsCompanyAt(path.join(tmp, 'company-404')), false, 'missing');
  writeFileSync(path.join(tmp, 'a-file'), 'x');
  assert.equal(holdsCompanyAt(path.join(tmp, 'a-file')), false, 'a file is no company folder');
});
