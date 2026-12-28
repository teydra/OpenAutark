// Owns: local selection with or without a company on a temporary PC. Never: real companies, credentials or devices.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { companiesOfUser, createLocalUser, listLocalUsers, openLocalUser, usersApart, withLocalUser } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, LEGACY, profileFile, startPerson } from '../../../src/runtime/root/person.ts';
import { createForLocalUser, localProfile, profileEntries, profileLogins, saveProfile } from '../../../src/runtime/root/profiles.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-local-users-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const photo = 'data:image/jpeg;base64,abcd';

function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const app = { companies, dataDir: first };
  const company = (n: number) => ({ companies, dataDir: n === 1 ? first : path.join(dir, 'company-' + n) });
  const setup = (n: number, name = 'Dana Lane') => {
    const { dataDir } = company(n);
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ profile: { name, company: 'Studio ' + n } }));
    return company(n);
  };
  const root = path.join(dir, '.profiles');
  const registry = path.join(root, 'local');
  const record = (id: string) => path.join(registry, id, 'profile.json');
  const restart = () => ({ companies: { dir, first }, dataDir: first });
  return { app, dir, root, registry, record, setup, restart };
}

test('adding a namesake and switching back leave existing links, photos, settings and plan homes alone', (t) => {
  const prior = usersApart.on;
  usersApart.on = false;
  t.after(() => { usersApart.on = prior; });
  const { app, dir, root, setup, restart } = pc();
  const first = setup(1);
  const second = setup(2);
  const third = setup(3);
  const id = randomUUID();
  const other = randomUUID();
  bind(first.dataDir, { id, storeId: LEGACY });
  bind(second.dataDir, { id, storeId: randomUUID() });
  bind(third.dataDir, { id: other, storeId: LEGACY });
  const old = [first, second, third];
  const stores = old.map((company) => profileLogins(company));
  assert.equal(stores[0], path.join(dir, 'logins'));
  assert(stores[0] !== stores[1] && stores[0] === stores[2]);
  saveProfile(first, 'Dana Lane', photo);
  const files = old.flatMap(({ dataDir }) => [bindingFile(dataDir), path.join(dataDir, 'settings.json')]);
  files.push(profileFile(dir, id), path.join(root, 'owners.db'));
  const before = files.map((file) => readFileSync(file));
  const created = createLocalUser(app, '  Dana Lane  ');
  assert(created.id !== id && created.id !== other && created.id !== LEGACY);
  assert.equal(created.name, 'Dana Lane');
  assert.equal(created.username, localProfile(first)?.username);
  assert.equal(created.photo, undefined);
  const users = listLocalUsers(restart());
  assert.equal(users.length, 3);
  assert.equal(new Set(users.map((row) => row.id)).size, 3);
  const fresh = openLocalUser(second, created.id);
  assert.deepEqual(fresh.companies, []);
  assert(JSON.stringify(fresh.profile) === JSON.stringify(created));
  assert.deepEqual(Object.keys(fresh).sort(), ['companies', 'profile']);
  const back = openLocalUser(restart(), id);
  assert.equal(back.profile.photo, photo);
  assert.deepEqual(back.companies.map((row) => row.id), [null, 'company-2']);
  assert.deepEqual(openLocalUser(app, other).companies.map((row) => row.id), ['company-3']);
  assert.equal(profileEntries(app, listCompanies(app)).length, 3);
  assert(files.every((file, i) => before[i].equals(readFileSync(file))));
  assert(old.every((company, i) => profileLogins(company) === stores[i]));
});

test('companies from before there were users are one row, which any of their ids opens; an added user has their own', (t) => {
  const prior = usersApart.on;
  usersApart.on = false;
  t.after(() => { usersApart.on = prior; });
  const { app, setup, restart } = pc();
  const [here, other, bare] = [randomUUID(), randomUUID(), randomUUID()];
  const store = randomUUID();
  bind(setup(1).dataDir, { id: here, storeId: LEGACY });
  bind(setup(2, 'Dana Day').dataDir, { id: other, storeId: store });
  bind(setup(3, '').dataDir, { id: bare, storeId: randomUUID() });
  const added = createLocalUser(app, 'Lou');
  bind(setup(4, 'Lou').dataDir, { id: added.id, storeId: added.id });
  const rows = () => listLocalUsers(restart()).map((row) => row.id).sort();
  const opened = (id: string) => openLocalUser(restart(), id).companies.map((row) => row.id);
  assert.deepEqual(rows(), [here, other, bare, added.id].sort());
  assert.deepEqual(opened(other), ['company-2']);
  usersApart.on = true;
  assert.deepEqual(rows(), [here, added.id].sort(), 'the current company names the row');
  for (const id of [here, other, bare]) assert.deepEqual(opened(id), [null, 'company-2', 'company-3']);
  assert.deepEqual(opened(added.id), ['company-4']);
  const names = [here, other, bare].map((id) => { const { profile } = openLocalUser(app, id); assert.equal(profile.id, id); return profile.name; });
  assert.deepEqual(names, ['Dana Lane', 'Dana Day', 'Dana Lane'], 'a name of its own stays; without one the row\'s name shows');
  assert.throws(() => openLocalUser(app, randomUUID()), { code: 'not_found' });
  const owners: unknown[] = [];
  withLocalUser(app, other, (owner) => { owners.push(owner); return 'company-5'; });
  assert.deepEqual(owners, [{ id: other, storeId: store }], 'a new company gets the chosen id and the store that goes with it');
});

test('a company-free PC can create, reopen and validate users without making company or owner files', () => {
  const { app, dir, root, restart } = pc();
  for (const name of ['', ' ', 'x'.repeat(121), 'Two\nlines']) assert.throws(() => createLocalUser(app, name), { code: 'bad_request' });
  assert.throws(() => createLocalUser(app, 'Dana', 'image'), { code: 'bad_request' });
  assert.throws(() => createLocalUser(app, 'Dana', photo + 'a'.repeat(48000)), { code: 'bad_request' });
  assert.throws(() => createLocalUser({ dataDir: app.dataDir }, 'Dana'), { code: 'unavailable' });
  assert.deepEqual(listLocalUsers(app), []);
  assert(!existsSync(dir));
  const user = createLocalUser(app, '  Ina   Day  ', photo);
  const home = openLocalUser(restart(), user.id);
  assert.equal(home.profile.name, 'Ina   Day');
  assert.equal(home.profile.username, 'ina.day');
  assert.equal(home.profile.photo, photo);
  assert.deepEqual(home.companies, []);
  assert.equal(listLocalUsers(restart()).length, 1);
  assert(!existsSync(app.dataDir));
  assert.deepEqual(readdirSync(dir).sort(), ['.profiles', 'person-memory']);
  assert.deepEqual(readdirSync(path.join(dir, 'person-memory'), { recursive: true }).sort(), ['.users', path.join('.users', user.id)], 'an empty folder for their notes');
  assert.deepEqual(readdirSync(root), ['local']);
  assert.throws(() => openLocalUser(app, 'Ina   Day'), { code: 'not_found' });
  assert.throws(() => openLocalUser(app, randomUUID()), { code: 'not_found' });
});

test('only committed bindings identify companies, including an old company not started since migration', () => {
  const { app, dir, setup, restart } = pc();
  setup(1);
  const closed = setup(2);
  writeFileSync(bindingFile(closed.dataDir), JSON.stringify({ id: LEGACY }));
  const fresh = createLocalUser(app, 'Dana Lane');
  assert.equal(listLocalUsers(app).length, 1, 'names alone and the old default are not bindings');
  assert(!existsSync(bindingFile(app.dataDir)));
  assert.equal(profileLogins(app), path.join(dir, 'logins'));
  const original = localProfile(app)!;
  assert(original.id !== fresh.id);
  assert.deepEqual(openLocalUser(restart(), original.id).companies.map((row) => row.id), [null, 'company-2']);
  assert.deepEqual(openLocalUser(app, fresh.id).companies, []);
  renameSync(closed.dataDir, path.join(dir, '.previous'));
  setup(2);
  assert.deepEqual(openLocalUser(app, original.id).companies.map((row) => row.id), [null], 'reusing a folder name does not reuse the binding');
  assert(!existsSync(bindingFile(closed.dataDir)));
});

test('a saved card, incomplete registration, unreadable binding and removed company add nobody', () => {
  const { app, dir, registry, record, setup, restart } = pc();
  const original = createLocalUser(app, 'Dana Lane');
  const orphan = randomUUID();
  const card = { id: orphan, name: original.name };
  writeFileSync(profileFile(dir, orphan), JSON.stringify(card));
  mkdirSync(path.join(registry, orphan));
  writeFileSync(path.join(registry, orphan, 'pending'), JSON.stringify({ ...card, version: 1 }));
  const removed = setup(1);
  bind(removed.dataDir, { id: orphan, storeId: orphan });
  writeFileSync(path.join(removed.dataDir, REMOVED_FILE), '');
  const broken = setup(2);
  writeFileSync(bindingFile(broken.dataDir), '{');
  const third = setup(3);
  bind(third.dataDir, { id: randomUUID(), storeId: orphan });
  const thirdId = localProfile(third)!.id;
  writeFileSync(profileFile(dir, thirdId), JSON.stringify(card));
  const check = () => {
    const users = listLocalUsers(restart());
    assert.equal(users.length, 1);
    assert(users[0].id === original.id);
    assert.throws(() => openLocalUser(app, orphan), { code: 'not_found' });
    assert.throws(() => openLocalUser(app, thirdId), { code: 'not_found' });
    assert.deepEqual(openLocalUser(app, original.id).companies, []);
  };
  check();
  for (const bad of ['{', JSON.stringify(card), JSON.stringify({ version: 1, ...original })]) {
    writeFileSync(record(orphan), bad);
    check();
  }
});

test('a registered user appears once with a company, then keeps the latest card without it', () => {
  const { app, restart, setup } = pc();
  const user = createLocalUser(app, 'Dana Lane', photo);
  const company = setup(1);
  bind(company.dataDir, { id: user.id, storeId: user.id });
  saveProfile(company, 'Dana Day', null);
  assert.equal(listLocalUsers(app).length, 1);
  assert.equal(openLocalUser(app, user.id).companies.length, 1);
  writeFileSync(path.join(company.dataDir, REMOVED_FILE), '');
  const home = openLocalUser(restart(), user.id);
  assert.equal(home.profile.name, 'Dana Day');
  assert.equal(home.profile.photo, undefined);
  assert.deepEqual(home.companies, []);
});

/** Run the other window just before publication. No scheduler or sleeps. */
function atPublication(run: () => void) {
  const rename = fs.renameSync;
  const restore = () => { fs.renameSync = rename; syncBuiltinESMExports(); };
  fs.renameSync = (from, to) => {
    restore();
    run();
    rename(from, to);
  };
  syncBuiltinESMExports();
  return restore;
}

test('two windows can create identical names without losing a publication', (t) => {
  const { app, restart } = pc();
  let other: string | undefined;
  t.after(atPublication(() => {
    assert.equal(listLocalUsers(restart()).length, 0);
    other = createLocalUser(restart(), 'Dana Lane').id;
    assert.equal(listLocalUsers(app).length, 1);
  }));
  const first = createLocalUser(app, 'Dana Lane');
  assert(other && first.id !== other);
  assert.equal(listLocalUsers(restart()).length, 2);
  for (const id of [first.id, other]) assert.deepEqual(openLocalUser(app, id).companies, []);
});

test('an interrupted publication leaves the previous user selectable; a retry creates just one more', (t) => {
  const { app, restart, registry } = pc();
  const before = createLocalUser(app, 'Dana Lane');
  let interrupted = false;
  t.after(atPublication(() => {
    interrupted = true;
    throw new Error('interrupted');
  }));
  assert.throws(() => createLocalUser(app, 'Dana Lane', photo), { code: 'unavailable' });
  assert(interrupted);
  assert.equal(readdirSync(registry).length, 1);
  const users = listLocalUsers(restart());
  assert.equal(users.length, 1);
  assert(users[0].id === before.id);
  const other = createLocalUser(restart(), 'Dana Lane', photo);
  assert.equal(listLocalUsers(app).length, 2);
  assert.equal(openLocalUser(app, other.id).profile.photo, photo);
  assert.equal(openLocalUser(app, before.id).profile.photo, undefined);
});

test('an adding that fails leaves nothing of its user, whether it was the card or the folder for their notes', (t) => {
  const { app, dir, registry } = pc();
  const memory = path.join(dir, 'person-memory');
  const fails = () => {
    assert.throws(() => createLocalUser(app, 'Dana Lane'), { code: 'unavailable' });
    assert.deepEqual(readdirSync(registry), []);
    assert.deepEqual(listLocalUsers(app), []);
  };
  let before: string[] = [];
  t.after(atPublication(() => {
    before = readdirSync(path.join(memory, '.users'));
    throw new Error('interrupted');
  }));
  fails();
  assert.equal(before.length, 1, 'the folder is there before the card');
  assert.deepEqual(readdirSync(memory), [], 'the PC is again one without an added user');
  rmSync(memory, { recursive: true });
  writeFileSync(memory, 'no folder');
  fails();
  rmSync(memory);
  const { id } = createLocalUser(app, 'Dana Lane');
  assert.deepEqual(readdirSync(path.join(memory, '.users')), [id]);
  t.after(atPublication(() => { throw new Error('interrupted'); }));
  assert.throws(() => createLocalUser(app, 'Dana Lane'), { code: 'unavailable' });
  assert.deepEqual(readdirSync(path.join(memory, '.users')), [id], 'the one who is there keeps theirs');
});

test('an adding that fails leaves no folder for notes, also when its unfinished card cannot be removed', (t) => {
  const { app, dir, registry } = pc();
  let interrupted = false;
  t.after(atPublication(() => {
    const pending = path.join(registry, readdirSync(registry)[0]!, 'pending');
    rmSync(pending);
    mkdirSync(pending); // stands for a file another program holds: removing it fails
    interrupted = true;
    throw new Error('interrupted');
  }));
  assert.throws(() => createLocalUser(app, 'Dana Lane'), { code: 'unavailable' });
  assert(interrupted);
  assert.equal(readdirSync(registry).length, 1, 'the unfinished card stayed');
  assert.deepEqual(readdirSync(path.join(dir, 'person-memory')), [], 'the PC is still one without an added user');
  assert.deepEqual(listLocalUsers(app), []);
});

test('an older binding names its person separately from its store even when the owner record is unavailable', (t) => {
  const prior = usersApart.on;
  usersApart.on = false;
  t.after(() => { usersApart.on = prior; });
  const { app, setup, restart, root } = pc();
  const first = setup(1);
  const known = setup(2);
  const pending = setup(3);
  const shown = randomUUID();
  bind(first.dataDir, { id: LEGACY, storeId: LEGACY });
  writeFileSync(bindingFile(known.dataDir), JSON.stringify({ id: LEGACY, shown }));
  const file = path.join(root, 'owners.db');
  mkdirSync(root, { recursive: true });
  writeFileSync(file, 'unreadable');
  const added = createLocalUser(app, 'Dana Lane');
  assert.equal(listLocalUsers(restart()).length, 3);
  assert.deepEqual(openLocalUser(app, LEGACY).companies.map((row) => row.id), [null]);
  assert.deepEqual(openLocalUser(app, shown).companies.map((row) => row.id), ['company-2']);
  assert.deepEqual(openLocalUser(app, added.id).companies, []);
  assert(!existsSync(bindingFile(pending.dataDir)));
  assert.equal(readFileSync(file, 'utf8'), 'unreadable');
});

test("an added user's company whose binding file is lost stays theirs, by what its last start recorded", (t) => {
  const prior = usersApart.on;
  usersApart.on = true;
  t.after(() => { usersApart.on = prior; });
  const { app, dir, setup } = pc();
  const first = setup(1);
  startPerson(first);
  const kim = createLocalUser(app, 'Kim').id;
  const id = createForLocalUser(app, { profileId: kim, company: 'Kims' });
  const theirs = { companies: app.companies, dataDir: path.join(dir, id) };
  writeFileSync(path.join(theirs.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'Kim', company: 'Kims' } }));
  startPerson(theirs);
  const ids = (from: typeof theirs) => companiesOfUser(from).map((row) => row.id);
  assert.deepEqual([ids(first), ids(theirs)], [[null], [id]]);
  rmSync(bindingFile(theirs.dataDir));
  assert.deepEqual([ids(first), ids(theirs)], [[null], [id]]);
  assert.equal(startPerson(theirs).id, kim, 'and its next start says so again');
  assert.equal(JSON.parse(readFileSync(bindingFile(theirs.dataDir), 'utf8')).id, kim);
});
