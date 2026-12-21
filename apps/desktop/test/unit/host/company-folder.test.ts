// 21.12.2026 when a company folder holds a company (src/host/company-folder.ts), on real temp folders: anything besides
// logs\ makes it one at any age; an empty or only-logs folder counts only while young (a company in creation from "+"),
// a missing folder never, an unreadable one always (only a sure leftover is one).
// Owns: these assertions only. Never: touches the real data folders.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CREATING_MS, holdsCompany, holdsCompanyAt } from '../../../src/host/company-folder.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-company-folder-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const age = (entries: string[], ms: number) => { const at = new Date(Date.now() - ms); for (const entry of entries) utimesSync(entry, at, at); };

test('the rule: anything besides logs is a company; an empty or only-logs folder only while it is young', () => {
  assert.equal(holdsCompany(['logs', 'settings.json'], Number.POSITIVE_INFINITY), true);
  assert.equal(holdsCompany(['restore-from.json'], Number.POSITIVE_INFINITY), true, 'a staged import');
  assert.equal(holdsCompany(['logs'], CREATING_MS - 1), true, 'in creation');
  assert.equal(holdsCompany([], 0), true, 'just made by "+"');
  assert.equal(holdsCompany(['logs'], CREATING_MS), false);
  assert.equal(holdsCompany(['Logs'], CREATING_MS), false, 'case-insensitive, as on Windows');
  assert.equal(holdsCompany([], CREATING_MS), false);
});

test('read from a folder: its own time and its entries\' count, a missing folder is none, a real company stays one at any age', () => {
  const leftover = path.join(tmp, 'company-7');
  mkdirSync(path.join(leftover, 'logs'), { recursive: true });
  writeFileSync(path.join(leftover, 'logs', 'sleeper.log'), 'wake helper started\n');
  assert.equal(holdsCompanyAt(leftover), true, 'young: it may be a company in creation');
  age([path.join(leftover, 'logs'), leftover], 2 * CREATING_MS);
  assert.equal(holdsCompanyAt(leftover), false, 'only logs, long unchanged: a leftover');
  assert.equal(holdsCompanyAt(leftover, Date.now() - 2 * CREATING_MS + 1_000), true, 'the clock decides, not the content alone');

  const fresh = path.join(tmp, 'company-9');
  mkdirSync(fresh);
  assert.equal(holdsCompanyAt(fresh), true, 'empty and new');
  age([fresh], 2 * CREATING_MS);
  assert.equal(holdsCompanyAt(fresh), false, 'empty and old');

  const real = path.join(tmp, 'company-3');
  mkdirSync(path.join(real, 'logs'), { recursive: true });
  writeFileSync(path.join(real, 'workforce.db'), 'db');
  age([path.join(real, 'workforce.db'), path.join(real, 'logs'), real], 365 * 24 * 60 * 60_000);
  assert.equal(holdsCompanyAt(real), true);

  assert.equal(holdsCompanyAt(path.join(tmp, 'company-404')), false, 'missing');
  writeFileSync(path.join(tmp, 'a-file'), 'x');
  assert.equal(holdsCompanyAt(path.join(tmp, 'a-file')), false, 'a file is no company folder');
});
