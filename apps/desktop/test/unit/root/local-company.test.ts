// Owns: creating a company from a local user's home on a temporary PC.
// Never: starts a window, opens a real account or connects to a device.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { luhnDigit } from '../../../src/shared/model/remote.ts';
import { homeKey } from '../../../src/runtime/accounts/company-homes.ts';
import { knownHomes, recordHome } from '../../../src/runtime/accounts/home-access.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { keepRemoved, removedIn, seenIn } from '../../../src/runtime/root/home-owners.ts';
import { createLocalUser, listLocalUsers, openLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, bound, LEGACY, owners, profileFile, readJson, recorded } from '../../../src/runtime/root/person.ts';
import { createForLocalUser, createForProfile, dropHandedCode, handedCode, joinForLocalUser, joinProfile, localProfile, madeToJoin, profileEntries, profileLogins, saveProfile } from '../../../src/runtime/root/profiles.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-local-create-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const photo = 'data:image/jpeg;base64,abcd';

// Older versions could reassign even a registered user's companies. Keep testing their data and race handling.
function legacy(t: TestContext) {
  const prior = usersApart.on;
  usersApart.on = false;
  t.after(() => { usersApart.on = prior; });
}

test('the picker keeps two registered users apart even when their names match', () => {
  assert.equal(usersApart.on, true);
  const { app, make, rows } = pc();
  const a = createLocalUser(app, 'Dana');
  const b = createLocalUser(app, 'Dana');
  const first = make(a.id);
  make(b.id);
  assert.throws(() => joinProfile(first, profileEntries(first, listCompanies(first)), b.id), { code: 'not_found' });
  assert.deepEqual(rows(a.id), ['company-2']);
  assert.deepEqual(rows(b.id), ['company-3']);
});

function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const app = { companies, dataDir: first };
  const restart = () => ({ companies: { dir, first }, dataDir: first });
  const root = path.join(dir, '.profiles');
  const store = (id: string) => path.join(dir, 'logins', '.profiles', id);
  const record = (id: string) => path.join(root, 'local', id, 'profile.json');
  const at = (folder: string) => ({ companies, dataDir: path.join(dir, folder) });
  const make = (profileId: string, company = 'Studio') => at(createForLocalUser(restart(), { profileId, company }));
  const rows = (id: string) => openLocalUser(restart(), id).companies.map((row) => row.id);
  return { app, dir, root, record, store, at, restart, make, rows };
}

test('a namesake gets an independent first company; reopening and making another keep that exact choice', () => {
  const { app, dir, record, store, make, restart, rows } = pc();
  const host = randomUUID();
  mkdirSync(app.dataDir);
  writeFileSync(bindingFile(app.dataDir), JSON.stringify({ id: LEGACY, shown: host }));
  saveProfile(app, 'Dana Lane');
  const settings = path.join(app.dataDir, 'settings.json');
  writeFileSync(settings, JSON.stringify({ profile: { name: 'Dana Lane', company: 'Original' } }));
  const home = path.join(dir, 'logins', 'example', 'plan');
  mkdirSync(home, { recursive: true });
  const note = path.join(home, 'note');
  writeFileSync(note, 'Original');
  // Only the columns the first ownership record reads, and a stand-in paired row. No credentials.
  const file = path.join(app.dataDir, 'workforce.db');
  {
    using db = new DatabaseSync(file);
    db.exec("CREATE TABLE accounts(provider TEXT, auth TEXT, home TEXT, detected INTEGER); CREATE TABLE devices(name TEXT, paired_at INTEGER); INSERT INTO devices VALUES ('Phone', 1)");
    db.prepare("INSERT INTO accounts VALUES ('example', 'cli', ?, 0)").run(home);
  }
  assert(profileLogins(app) === path.join(dir, 'logins'));
  assert(knownHomes(app).mine.has(homeKey(home)));
  const files = [file, settings, bindingFile(app.dataDir), profileFile(dir, host), note];
  const before = files.map((item) => readFileSync(item));
  const older = recorded(app, seenIn);
  const person = createLocalUser(app, 'Dana Lane', photo);
  const first = make(person.id, '  Studio  ');
  const owner = bound(first)!;
  assert(owner.id === person.id && owner.storeId === person.id && person.id !== host);
  assert.equal(owner.company, 'Studio');
  assert(!madeToJoin(first));
  assert(profileLogins(first) === store(person.id));
  assert.deepEqual(readdirSync(store(person.id)), []);
  assert(!knownHomes(first).mine.has(homeKey(home)));
  assert(!existsSync(path.join(first.dataDir, 'workforce.db')));
  assert(JSON.stringify(localProfile(first)) === JSON.stringify(person));
  assert.deepEqual(Object.keys(readJson(record(person.id))).sort(), ['id', 'version']);
  assert.deepEqual(rows(host), [null]);
  assert.deepEqual(rows(person.id), ['company-2']);
  saveProfile(first, 'Dana Day', null);
  const second = make(person.id, 'Another studio');
  assert(profileLogins(second) === store(person.id));
  assert.equal(localProfile(second)?.name, 'Dana Day');
  assert.equal(localProfile(second)?.photo, undefined);
  assert.deepEqual(rows(person.id), ['company-2', 'company-3']);
  assert.equal(listLocalUsers(restart()).length, 2);
  assert(files.every((item, i) => readFileSync(item).equals(before[i])));
  const started = recorded(app, seenIn);
  assert.deepEqual(['company-2', 'company-3'].map((folder) => started.get(folder)?.id), [person.id, person.id], 'the record of this PC names the new companies as theirs');
  assert.deepEqual(new Map([...started].filter(([folder]) => !/^company-[23]$/.test(folder))), older, 'and says of the first what it said');
  assert(knownHomes(restart()).mine.has(homeKey(home)));
});

test('registration does not add a join target or supply a name for an unnamed first binding', () => {
  const { app, dir, record, rows, make } = pc();
  const host = randomUUID();
  bind(app.dataDir, { id: host, storeId: host });
  const user = createLocalUser(app, 'Dana Lane');
  assert.deepEqual(rows(host), [null]);
  assert.equal(openLocalUser(app, host).profile.name, '');
  assert.throws(() => make(host), { code: 'bad_request' });
  const entries = profileEntries(app, listCompanies(app));
  assert.throws(() => joinProfile(app, entries, user.id), { code: 'not_found' });
  assert.throws(() => createForProfile(app, entries, { profileId: user.id, company: 'Studio' }), { code: 'not_found' });
  assert(bound(app)?.id === host);
  const headless = { dataDir: app.dataDir };
  assert.deepEqual(listLocalUsers(headless), []);
  assert.throws(() => openLocalUser(headless, user.id), { code: 'not_found' });
  assert.throws(() => createForLocalUser(headless, { profileId: user.id, company: 'Studio' }));
  assert(existsSync(record(user.id)) && !existsSync(profileFile(dir, user.id)));
});

test('only an explicit local selection starts a named company', () => {
  const { app, dir, root, make, rows } = pc();
  mkdirSync(app.dataDir);
  writeFileSync(path.join(app.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'Dana' } }));
  const user = createLocalUser(app, 'Dana');
  const orphan = randomUUID();
  writeFileSync(profileFile(dir, orphan), JSON.stringify({ id: orphan, name: user.name }));
  for (const id of [LEGACY, user.name, orphan, randomUUID()]) assert.throws(() => make(id), { code: 'not_found' });
  assert.throws(() => make(''), { code: 'bad_request' });
  for (const company of [' ', 'Studio\nTwo', 'a'.repeat(201)]) assert.throws(() => make(user.id, company), { code: 'bad_request' });
  for (const input of [{ company: 'Studio' }, { profileId: user.id, start: 'join' }, { profileId: user.id, company: 'Studio', name: 'Dana' },
    { profileId: user.id, company: 'Studio', storeId: LEGACY }]) {
    assert.throws(() => createForLocalUser(app, input as Parameters<typeof createForLocalUser>[1]), { code: 'bad_request' });
  }
  assert(!existsSync(path.join(root, 'owners.db')));
  assert.deepEqual(rows(user.id), []);
  assert(!existsSync(profileFile(dir, user.id)));
});

test('the verified person keeps the chosen older store, not the current company’s or the display name', (t) => {
  legacy(t);
  const { app, dir, at, make, rows } = pc();
  const shown = randomUUID();
  const host = randomUUID();
  const storeId = randomUUID();
  const original = at('company-2');
  const other = at('company-3');
  bind(app.dataDir, { id: host, storeId: host });
  saveProfile(app, 'Dana');
  mkdirSync(original.dataDir);
  writeFileSync(bindingFile(original.dataDir), JSON.stringify({ id: LEGACY, shown }));
  writeFileSync(path.join(original.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'Dana' } }));
  bind(other.dataDir, { id: shown, storeId });
  const first = make(shown);
  assert(bound(first)?.id === shown && bound(first)?.storeId === LEGACY);
  assert.equal(localProfile(first)?.name, 'Dana');
  assert(readJson(profileFile(dir, shown)).id === shown);
  const next = at(createForLocalUser(other, { profileId: shown, company: 'Side' }));
  assert(bound(next)?.id === shown && bound(next)?.storeId === storeId);
  assert.deepEqual(rows(host), [null]);
  assert.deepEqual(rows(shown), ['company-2', 'company-3', 'company-4', 'company-5']);
  writeFileSync(path.join(app.dataDir, REMOVED_FILE), '');
  assert.throws(() => make(host), { code: 'not_found' });
});

test('a saved folder decision can start a company without writing into its closed source', () => {
  const { app, at, make } = pc();
  const other = at('company-2');
  for (const [where, name] of [[app, 'Dana'], [other, 'Kim']] as const) {
    mkdirSync(where.dataDir, { recursive: true });
    writeFileSync(path.join(where.dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
  }
  profileLogins(app);
  const owner = bound(other)!;
  const made = make(owner.id);
  assert(bound(made)?.id === owner.id && bound(made)?.storeId === owner.storeId);
  assert(!existsSync(bindingFile(other.dataDir)));
});

test('losing a last company retains the latest profile, not a second copy of the original name or photo', () => {
  const { app, dir, restart, make } = pc();
  const user = createLocalUser(app, 'Dana', photo);
  const first = make(user.id);
  saveProfile(first, 'Kim', null);
  writeFileSync(path.join(first.dataDir, REMOVED_FILE), '');
  const after = openLocalUser(restart(), user.id);
  assert.equal(after.profile.name, 'Kim');
  assert.equal(after.profile.photo, undefined);
  assert.deepEqual(after.companies, []);
  rmSync(profileFile(dir, user.id));
  const missing = openLocalUser(restart(), user.id);
  assert.equal(missing.profile.name, '');
  assert.equal(missing.profile.photo, undefined);
  assert.throws(() => make(user.id), { code: 'bad_request' });
});

test('reassignment between namesakes leaves the original registration but not a claim on the reassigned store', (t) => {
  legacy(t);
  const { app, restart, rows, make, store } = pc();
  const former = createLocalUser(app, 'Dana');
  const current = createLocalUser(app, 'Dana');
  const first = make(former.id);
  const second = make(current.id);
  writeFileSync(path.join(store(former.id), 'note'), 'Original');
  joinProfile(first, profileEntries(first, listCompanies(first)), current.id);
  assert.deepEqual(rows(former.id), []);
  assert.deepEqual(rows(current.id), ['company-2', 'company-3']);
  assert.equal(listLocalUsers(restart()).length, 2);
  assert(profileLogins(first) === store(former.id) && profileLogins(second) === store(current.id));
  const fresh = make(former.id);
  const chosen = profileLogins(fresh)!;
  assert(chosen !== store(former.id) && chosen !== store(current.id));
  assert.deepEqual(readdirSync(chosen), []);
  assert(profileLogins(make(former.id)) === chosen);
  assert.deepEqual(rows(former.id), ['company-4', 'company-5']);
  assert.deepEqual(rows(current.id), ['company-2', 'company-3']);
  assert.equal(readFileSync(path.join(store(former.id), 'note'), 'utf8'), 'Original');
});

/** Let the other window commit just as this one requests the owner transaction.
 * Both use the real database; the order doesn't depend on a worker winning a race. */
function beforeOwnerWrite(t: TestContext, finish: () => void): void {
  const { exec } = DatabaseSync.prototype;
  let waiting = true;
  t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    if (waiting && sql === 'BEGIN IMMEDIATE') {
      waiting = false;
      finish();
    }
    exec.call(this, sql);
  });
}

test('creating a second company during reassignment keeps the first user’s plans and removals after restart', (t) => {
  legacy(t);
  const { app, at, make, rows, store } = pc();
  const first = createLocalUser(app, 'Dana');
  const second = createLocalUser(app, 'Kim');
  const original = make(first.id);
  const other = make(second.id);
  const plan = path.join(store(first.id), 'claude', 'plan');
  mkdirSync(plan, { recursive: true });
  recordHome(original, { provider: 'claude', home: plan }); // recorded for the person, not run by the company
  owners(original, (db) => keepRemoved(db, first.id, [['claude:old', 1]]));
  assert(knownHomes(original).mine.has(homeKey(plan)));
  assert(!knownHomes(other).mine.has(homeKey(plan)));

  const entries = profileEntries(original, listCompanies(original));
  beforeOwnerWrite(t, () => { make(first.id, 'Office'); });
  joinProfile(original, entries, second.id);

  assert.deepEqual(rows(first.id), ['company-4']);
  assert.deepEqual(rows(second.id), ['company-2', 'company-3']);
  for (const [folder, person, directory] of [
    ['company-4', first, first], ['company-2', second, first], ['company-3', second, second],
  ] as const) {
    const reopened = at(folder);
    assert(profileLogins(reopened) === store(directory.id));
    assert(bound(reopened)?.id === person.id);
    assert.equal(knownHomes(reopened).mine.has(homeKey(plan)), person === first);
    assert.equal(recorded(reopened, (db) => removedIn(db, person.id).has('claude:old')), person === first);
  }
});

test('a creation that waited for the last company’s reassignment makes nothing, and the plans follow that company', (t) => {
  legacy(t);
  const { app, at, make, rows, store } = pc();
  const first = createLocalUser(app, 'Dana');
  const second = createLocalUser(app, 'Kim');
  const original = make(first.id);
  make(second.id);
  const plan = path.join(store(first.id), 'claude', 'plan');
  mkdirSync(plan, { recursive: true });
  recordHome(original, { provider: 'claude', home: plan });

  const entries = profileEntries(original, listCompanies(original));
  beforeOwnerWrite(t, () => { joinProfile(original, entries, second.id); });
  assert.throws(() => make(first.id, 'Office'), { code: 'unavailable' });

  assert(!existsSync(at('company-4').dataDir));
  assert.deepEqual(rows(first.id), []);
  assert.deepEqual(rows(second.id), ['company-2', 'company-3']);
  assert(knownHomes(at('company-2')).mine.has(homeKey(plan)));
});

test('a later reassignment rechecks which profile the original company still belongs to', (t) => {
  legacy(t);
  const { app, make, rows, store, at } = pc();
  const original = createLocalUser(app, 'Dana');
  const next = createLocalUser(app, 'Kim');
  const last = createLocalUser(app, 'Lee');
  const source = make(original.id);
  make(next.id);
  make(last.id);
  const entries = profileEntries(source, listCompanies(source));
  beforeOwnerWrite(t, () => { joinProfile(source, entries, next.id); });
  assert.throws(() => joinProfile(source, entries, last.id), { code: 'unavailable' });
  assert.deepEqual(rows(next.id), ['company-2', 'company-3']);
  assert.deepEqual(rows(last.id), ['company-4']);
  assert(profileLogins(at('company-2')) === store(original.id));
});

test('reassignment can use the first owner record before any old company has started', (t) => {
  legacy(t);
  const { app, at, rows } = pc();
  const sibling = at('company-2');
  const target = at('company-3');
  for (const [where, name] of [[app, 'Dana'], [sibling, 'Dana'], [target, 'Kim']] as const) {
    mkdirSync(where.dataDir, { recursive: true });
    writeFileSync(path.join(where.dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
  }
  const first = bound(app)!.id;
  const second = bound(target)!.id;
  joinProfile(app, profileEntries(app, listCompanies(app)), second);
  assert.deepEqual(rows(first), ['company-2']);
  assert.deepEqual(rows(second), [null, 'company-3']);
  assert(!existsSync(bindingFile(sibling.dataDir)));
});

test('an unreadable live binding does not turn a promoted user into a first-time user', () => {
  const { app, make, rows } = pc();
  const user = createLocalUser(app, 'Dana');
  const first = make(user.id);
  const file = bindingFile(first.dataDir);
  const saved = readFileSync(file);
  writeFileSync(file, '{');
  assert.deepEqual(rows(user.id), []);
  assert.throws(() => make(user.id), { code: 'unavailable' });
  writeFileSync(file, saved);
  assert.deepEqual(rows(user.id), ['company-2']);
  assert(profileLogins(make(user.id)) === profileLogins(first));
});

test('an unavailable owner record or occupied standalone store stops the handover before publication', () => {
  const { app, dir, root, record, store, make, rows } = pc();
  const user = createLocalUser(app, 'Dana', photo);
  const marker = readFileSync(record(user.id));
  const owners = path.join(root, 'owners.db');
  writeFileSync(owners, 'unreadable');
  assert.throws(() => make(user.id), { code: 'unavailable' });
  assert.equal(readFileSync(owners, 'utf8'), 'unreadable');
  rmSync(owners);
  mkdirSync(store(user.id), { recursive: true });
  const note = path.join(store(user.id), 'note');
  writeFileSync(note, 'Original');
  assert.throws(() => make(user.id), { code: 'unavailable' });
  assert.deepEqual(rows(user.id), []);
  assert(!existsSync(profileFile(dir, user.id)));
  assert(readFileSync(record(user.id)).equals(marker));
  assert.equal(readFileSync(note, 'utf8'), 'Original');
});

for (const step of ['profile', 'registration', 'binding']) {
  test('retry after interruption at the ' + step + ' publishes one complete company', (t) => {
    const { app, dir, record, at, root, restart, store, make, rows } = pc();
    const user = createLocalUser(app, 'Dana', photo);
    const file = step === 'profile' ? profileFile(dir, user.id) : step === 'registration' ? record(user.id) : bindingFile(at('company-2').dataDir);
    let interrupted = false;
    const rename = fs.renameSync;
    const restore = () => { fs.renameSync = rename; syncBuiltinESMExports(); };
    t.after(restore);
    fs.renameSync = (from, to) => {
      if (to === file) {
        interrupted = true;
        restore();
        throw new Error('interrupted');
      }
      rename(from, to);
    };
    syncBuiltinESMExports();
    assert.throws(() => make(user.id), { code: 'unavailable' });
    assert(interrupted);
    assert.deepEqual(rows(user.id), []);
    assert.deepEqual(listCompanies(restart()).map((entry) => entry.id), [null]);
    assert(!existsSync(at('company-2').dataDir));
    assert(!readdirSync(dir).some((item) => item.startsWith('.new-')));
    assert(!readdirSync(root).some((item) => item.endsWith('.tmp')));
    assert(!existsSync(store(user.id)));
    assert.equal(openLocalUser(restart(), user.id).profile.photo, photo);
    const made = make(user.id);
    assert.deepEqual(rows(user.id), ['company-2']);
    assert(profileLogins(made) === store(user.id));
    assert.equal(localProfile(made)?.photo, photo);
    assert.equal(readJson(record(user.id)).version, 2);
  });
}

test('two windows making first companies converge on one user and one plan store', async () => {
  const { app, at, rows, store, restart } = pc();
  const user = createLocalUser(app, 'Dana');
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const workers = ['Studio', 'Office'].map((company) => new Worker(new URL('./local-company-worker.mjs', import.meta.url), {
    workerData: { app, gate, input: { profileId: user.id, company } },
  }));
  try {
    await Promise.all(workers.map((worker) => new Promise<void>((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', (status) => status ? reject(new Error('Company creation failed')) : resolve());
      worker.once('message', () => {
        if (Atomics.add(gate, 0, 1) + 1 === workers.length) Atomics.notify(gate, 0);
      });
    })));
  } finally { await Promise.all(workers.map((worker) => worker.terminate())); }
  assert.deepEqual(rows(user.id), ['company-2', 'company-3']);
  assert.equal(listLocalUsers(restart()).length, 1);
  const made = [at('company-2'), at('company-3')];
  assert.deepEqual(made.map((company) => bound(company)?.company).sort(), ['Office', 'Studio']);
  assert(made.every((company) => profileLogins(company) === store(user.id)));
});

function connecting(profileId: string) {
  const part = '12'.repeat(4);
  return { profileId, start: 'join' as const, code: part + luhnDigit(part) };
}

test('Connect hands off only to the new folder on the selected home, even with equal names', () => {
  const { app, at, restart, store, rows, make, record } = pc();
  const first = createLocalUser(app, 'Dana');
  const original = make(first.id);
  const old = readFileSync(bindingFile(original.dataDir));
  const other = createLocalUser(app, 'Dana');
  const input = connecting(other.id);
  const made = at(joinForLocalUser(restart(), input));
  assert(madeToJoin(made) && handedCode(made) === input.code);
  assert(!madeToJoin(original) && handedCode(original) === undefined);
  assert(readFileSync(bindingFile(original.dataDir)).equals(old));
  assert(localProfile(made)?.id === other.id && profileLogins(made) === store(other.id));
  assert(!readFileSync(record(other.id), 'utf8').includes(input.code));
  assert.deepEqual(rows(other.id), [path.basename(made.dataDir)]);
  dropHandedCode(made);
  assert(madeToJoin(made) && handedCode(made) === undefined);
  assert(profileLogins(make(other.id)) === store(other.id));
  assert(readFileSync(bindingFile(original.dataDir)).equals(old));
});

test('a missing user or malformed Connect handoff cannot reserve a folder', () => {
  const { app, restart, rows } = pc();
  const user = createLocalUser(app, 'Dana');
  const input = connecting(user.id);
  for (const change of [{ code: '' }, { code: 'invalid' }, { code: ` ${input.code}` }, { code: `https://example.test/pair/#${input.code}` }, { company: 'Studio' }, { start: 'new' }, { profileId: '' }]) {
    const bad = { ...input, ...change } as typeof input;
    assert.throws(() => joinForLocalUser(restart(), bad), { code: 'bad_request' });
  }
  assert.throws(() => joinForLocalUser(restart(), connecting(randomUUID())), { code: 'not_found' });
  assert.deepEqual(rows(user.id), []);
  assert.deepEqual(listCompanies(restart()).map((entry) => entry.id), [null]);
});

test('lost Connect handoff after publication keeps the same empty setup and its plan store', (t) => {
  const { app, restart, at, rows, store } = pc();
  const user = createLocalUser(app, 'Dana');
  const folder = at('company-2');
  const file = bindingFile(folder.dataDir);
  const rename = fs.renameSync;
  const restore = () => { fs.renameSync = rename; syncBuiltinESMExports(); };
  t.after(restore);
  fs.renameSync = (from, to) => {
    if (to === file && existsSync(file)) {
      restore();
      throw new Error('handoff interrupted');
    }
    rename(from, to);
  };
  syncBuiltinESMExports();
  assert.throws(() => joinForLocalUser(restart(), connecting(user.id)), { code: 'unavailable' });
  assert.deepEqual(rows(user.id), ['company-2']);
  assert(madeToJoin(folder) && handedCode(folder) === undefined);
  assert(existsSync(store(user.id)) && profileLogins(folder) === store(user.id));
});
