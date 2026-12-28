// Owns: "+" for a user who is on this PC already, with a second window open that gives their company to somebody else.
// Never: starts a window, opens a real account or connects to a device.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test, type TestContext } from 'node:test';
import { REMOVED_FILE, type ProfileCompanyInput } from '../../../src/shared/model/companies.ts';
import { luhnDigit } from '../../../src/shared/model/remote.ts';
import { homeKey } from '../../../src/runtime/accounts/company-homes.ts';
import { knownHomes, recordHome } from '../../../src/runtime/accounts/home-access.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { bind, bindingFile, bound } from '../../../src/runtime/root/person.ts';
import { createForProfile, handedCode, joinProfile, localProfile, madeToJoin, profileEntries, saveProfile } from '../../../src/runtime/root/profiles.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-picked-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Dana has the first company and a recorded plan. Kim is another legacy profile of the same PC user. */
function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const app = { companies, dataDir: first };
  const at = (folder: string) => ({ companies, dataDir: path.join(dir, folder) });
  const entries = () => profileEntries(app, listCompanies(app));
  const add = (input: ProfileCompanyInput) => at(createForProfile(app, entries(), input));
  const dana = randomUUID();
  bind(first, { id: dana, storeId: dana });
  saveProfile(app, 'Dana');
  const kim = bound(add({ company: 'Shop', name: 'Kim', own: true }))!.id;
  const plan = path.join(dir, 'logins', '.profiles', dana, 'claude', 'plan');
  mkdirSync(plan, { recursive: true });
  recordHome(app, { provider: 'claude', home: plan });
  return {
    app, dir, at, add, dana, kim,
    /** The other window says there that Dana's first company is Kim's. */
    give: () => { joinProfile(app, entries(), kim); },
    /** Whose every company here is, first to last. */
    persons: () => listCompanies(app).map((entry) => (bound(entry.id === null ? app : at(entry.id))?.id === kim ? 'Kim' : 'Dana')),
    runs: (where: typeof app) => knownHomes(where).mine.has(homeKey(plan)),
    leftOver: () => readdirSync(dir).filter((name) => name.startsWith('.new-')),
  };
}

/** The other window comes in exactly before this one opens its owner transaction, or as soon as it closed one. Both use
 * the real database; the order does not depend on a race. */
function otherWindow(t: TestContext, moment: 'BEGIN IMMEDIATE' | 'COMMIT', work: () => void): void {
  const { exec } = DatabaseSync.prototype;
  let due = true;
  t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    const now = due && sql === moment;
    if (now) due = false;
    if (now && moment !== 'COMMIT') work();
    exec.call(this, sql);
    if (now && moment === 'COMMIT') work();
  });
}

for (const more of [false, true]) {
  test('the company a user was picked from goes to somebody else first: the choice is gone and nothing is made' + (more ? ', also with another one left' : ''), (t) => {
    const { app, at, add, dana, kim, give, persons, runs, leftOver } = pc();
    if (more) add({ company: 'Studio', profileId: dana });
    const before = persons().length;
    otherWindow(t, 'BEGIN IMMEDIATE', give);
    assert.throws(() => add({ company: 'Office', profileId: dana }), { code: 'not_found', message: 'Choose a profile on this PC.' });
    assert.deepEqual(persons(), more ? ['Kim', 'Kim', 'Dana'] : ['Kim', 'Kim']);
    assert(!existsSync(at('company-' + (before + 1)).dataDir));
    assert.deepEqual(leftOver(), []);
    assert.equal(runs(app), !more, 'the plan goes along with the last company only');
    add({ company: 'Office', profileId: kim }); // picked again
    assert.equal(persons().at(-1), 'Kim');
  });
}

test('a company goes to somebody else right after another one was made for its user: that user keeps the new one and the plans', (t) => {
  const { app, add, dana, give, persons, runs } = pc();
  otherWindow(t, 'COMMIT', give);
  const office = add({ company: 'Office', profileId: dana });
  assert.deepEqual(persons(), ['Kim', 'Kim', 'Dana']);
  assert.equal(bound(office)?.company, 'Office');
  assert(runs(office) && !runs(app));
});

test('a company removed from this PC in that moment is no choice any more', (t) => {
  const { app, at, add, dana } = pc();
  otherWindow(t, 'BEGIN IMMEDIATE', () => writeFileSync(path.join(app.dataDir, REMOVED_FILE), ''));
  assert.throws(() => add({ company: 'Office', profileId: dana }), { code: 'not_found' });
  assert(!existsSync(at('company-3').dataDir));
});

test('a new name gets its company whatever happens to the others meanwhile', (t) => {
  const { app, add, dana, kim, give } = pc();
  otherWindow(t, 'BEGIN IMMEDIATE', give);
  const made = add({ company: 'Office', name: 'Lee' });
  assert.equal(localProfile(made)?.name, 'Lee');
  assert(![dana, kim].includes(bound(made)!.id) && bound(app)!.id === kim);
});

/** The first write of `file` fails, as if the app ended there. */
function interruptedAt(t: TestContext, stop: (to: string) => boolean): void {
  const rename = fs.renameSync;
  const restore = () => { fs.renameSync = rename; syncBuiltinESMExports(); };
  t.after(restore);
  fs.renameSync = (from, to) => {
    if (stop(String(to))) { restore(); throw new Error('interrupted'); }
    rename(from, to);
  };
  syncBuiltinESMExports();
}

test('interrupted before the new company is there, none is: no folder without a user, and the next try makes it', (t) => {
  const { at, add, dana, persons, leftOver } = pc();
  interruptedAt(t, (to) => to === bindingFile(at('company-3').dataDir));
  assert.throws(() => add({ company: 'Office', profileId: dana }), /interrupted/);
  assert(!existsSync(at('company-3').dataDir));
  assert.deepEqual(leftOver(), []);
  add({ company: 'Office', profileId: dana });
  assert.deepEqual(persons(), ['Dana', 'Kim', 'Dana']);
});

test('a file Windows holds for a moment is no reason to fail: the new company is there at the first try', (t) => {
  const { at, add, dana, persons, leftOver } = pc();
  const file = bindingFile(at('company-3').dataDir);
  const rename = fs.renameSync;
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const restore = () => { fs.renameSync = rename; Object.defineProperty(process, 'platform', platform); syncBuiltinESMExports(); };
  t.after(restore);
  let refused = 0;
  fs.renameSync = (from, to) => {
    Object.defineProperty(process, 'platform', platform);
    if (String(to) !== file || refused === 2) { rename(from, to); return; }
    refused++;
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' }); // only Windows waits and tries again
    throw Object.assign(new Error('held by a scanner'), { code: 'EPERM' });
  };
  syncBuiltinESMExports();
  add({ company: 'Office', profileId: dana });
  restore();
  assert.equal(refused, 2);
  assert.deepEqual(persons(), ['Dana', 'Kim', 'Dana']);
  assert.deepEqual(leftOver(), []);
});

test('interrupted once the new company is there, it stays its user\'s: the typed code is lost, not the company', (t) => {
  const { at, add, dana, persons, leftOver } = pc();
  const made = at('company-3');
  interruptedAt(t, (to) => to === bindingFile(made.dataDir) && existsSync(to));
  const part = '12'.repeat(4);
  assert.throws(() => add({ start: 'join', profileId: dana, code: part + luhnDigit(part) }), { code: 'unavailable', message: 'Open the new company to continue.' });
  assert.deepEqual(persons(), ['Dana', 'Kim', 'Dana']);
  assert(madeToJoin(made) && handedCode(made) === undefined);
  assert.deepEqual(leftOver(), []);
});

test('a company that is there counts, even if the owner record could not be closed after it', (t) => {
  const { app, add, dana, persons } = pc();
  const { exec } = DatabaseSync.prototype;
  let due = true;
  t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    if (due && sql === 'COMMIT') { due = false; throw new Error('disk full'); }
    exec.call(this, sql);
  });
  const office = add({ company: 'Office', profileId: dana });
  assert.deepEqual(persons(), ['Dana', 'Kim', 'Dana']);
  assert(bound(office)?.company === 'Office' && bound(app)?.id === dana);
});

test('an unreadable owner record still allows a company for the legacy user but not for a new registered user', () => {
  const { app, at, dir, add, dana, give, persons, leftOver } = pc();
  const record = path.join(dir, '.profiles', 'owners.db');
  writeFileSync(record, 'unreadable');
  const office = add({ company: 'Office', profileId: dana });
  assert(bound(office)?.id === dana && bound(office)?.storeId === dana && bound(office)?.company === 'Office');
  assert.equal(localProfile(add({ company: 'New', name: 'Lee', own: true }))?.name, 'Lee');
  assert.throws(() => add({ company: 'Separate', name: 'Pat' }), { code: 'unavailable', message: /Nothing was changed/ });
  assert(!existsSync(at('company-5').dataDir));
  assert(!existsSync(path.join(dir, '.profiles', 'local')));
  assert.deepEqual(leftOver(), []);
  assert.deepEqual(persons().slice(0, 3), ['Dana', 'Kim', 'Dana']);
  assert.throws(give, { code: 'unavailable' }); // so no window can give a company away meanwhile
  assert.equal(bound(app)?.id, dana);
  assert.equal(readFileSync(record, 'utf8'), 'unreadable');
});

test('the first company made for a user of an older PC leaves the record whole, even if it could not be closed after it', (t) => {
  const first = path.join(mkdtempSync(path.join(tmp, 'older-')), 'App');
  const app = { companies: { first, dir: first + ' Companies' }, dataDir: first };
  mkdirSync(first);
  writeFileSync(path.join(first, 'settings.json'), JSON.stringify({ profile: { name: 'Dana', company: 'First' } }));
  const made = { ...app, dataDir: path.join(app.companies.dir, 'company-2') };
  const { exec } = DatabaseSync.prototype;
  const fails = t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    if (sql === 'COMMIT' && existsSync(bindingFile(made.dataDir))) throw new Error('disk full');
    exec.call(this, sql);
  });
  const { id } = localProfile(app)!;
  assert.equal(createForProfile(app, profileEntries(app, listCompanies(app)), { company: 'Office', profileId: id }), 'company-2');
  fails.mock.restore();
  assert.equal(bound(made)?.id, id);
  assert(knownHomes(app).whole, 'who ran what before is still known');
});

test('while another window holds the owner record nothing is made for the picked user; once it is free the same choice works', (t) => {
  const { at, dir, add, dana, persons, leftOver } = pc();
  const { exec } = DatabaseSync.prototype;
  const hold = new DatabaseSync(path.join(dir, '.profiles', 'owners.db'));
  try {
    hold.exec('BEGIN IMMEDIATE');
    const waits = t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
      if (sql === 'BEGIN IMMEDIATE') exec.call(this, 'PRAGMA busy_timeout = 0'); // the five seconds are over at once
      exec.call(this, sql);
    });
    assert.throws(() => add({ company: 'Office', profileId: dana }), { code: 'unavailable', message: /Nothing was changed/ });
    assert(!existsSync(at('company-3').dataDir));
    assert.deepEqual(leftOver(), []);
    waits.mock.restore();
    hold.exec('ROLLBACK');
  } finally { hold.close(); }
  add({ company: 'Office', profileId: dana });
  assert.deepEqual(persons(), ['Dana', 'Kim', 'Dana']);
});
