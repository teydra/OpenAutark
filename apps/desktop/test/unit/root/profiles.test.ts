// A copy of the pre-profile layout. No real company, keychain, network or interactive session.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createServer, type AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { approvedPhone, grantPhone, linkProfile, ownerOf, takePhone } from '../../../src/runtime/remote/profile-phone.ts';
import { siblings as sameProfile } from '../../../src/runtime/remote/profile-pc.ts';
import { companyAnswers, companyRuns, listCompanies } from '../../../src/runtime/root/companies.ts';
import { RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { createForProfile, dropHandedCode, followProfile, handedCode, joinProfile, localProfile, madeToJoin, profileEntries, profileLogins, renamedElsewhere, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { withOwnFacts } from '../../../src/runtime/tools/builtin/companies.ts';
import { ownLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import { homeRoots } from '../../../src/runtime/system/paths.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { personalCalendar } from '../../../src/runtime/calendar/personal.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-profiles-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function fixture(label: string, names = Array(4).fill('Alex Lane')) {
  const first = path.join(tmp, label, 'Autark');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const app = { dataDir: first, companies };
  const other = (id: string) => ({ dataDir: path.join(dir, id), companies });
  for (const [i, company] of ['YMAD', 'Company 2', 'ORENDA', 'Teydra Lab'].entries()) {
    const data = i ? other('company-' + (i + 1)).dataDir : first;
    mkdirSync(data, { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ profile: { name: names[i], company } }));
  }
  const entries = () => profileEntries(app, listCompanies(app));
  return { app, other, entries, dir };
}

test('migration keeps the old settings and plan home; saved changes reach every linked company', () => {
  const { app, other, entries, dir } = fixture('upgrade');
  const old = path.join(dir, 'logins');
  mkdirSync(old);
  writeFileSync(path.join(old, 'marker'), 'keep');
  const settings = path.join(app.dataDir, 'settings.json');
  const before = readFileSync(settings);
  assert.equal(entries().length, 4);
  for (const company of [app, other('company-2'), other('company-3'), other('company-4')]) {
    assert.equal(profileLogins(company), old);
    assert.equal(profileLogins(company), old);
    assert.equal(localProfile(company)?.name, 'Alex Lane');
  }
  saveProfile(app, 'A. Lane', 'data:image/jpeg;base64,abcd');
  assert(entries().every(({ profile }) => profile?.name === 'A. Lane' && profile.photo));
  assert.equal(localProfile(other('company-2'))!.username, 'a.lane', 'a rename renames the username everywhere');
  saveProfile(app, 'Alex', null);
  assert.equal(localProfile(other('company-2'))?.photo, undefined);
  assert.deepEqual(readFileSync(settings), before);
  assert.equal(readFileSync(path.join(old, 'marker'), 'utf8'), 'keep');
});

test('old companies of different persons get their own profiles; a new company and a rename stay with that person', () => {
  const { app, other } = fixture('persons', ['Isa', 'Alex Lane', 'Kim', 'Alex Lane']);
  const [isa, alex, kim, alex2] = [app, other('company-2'), other('company-3'), other('company-4')];
  const old = profileLogins(isa);
  for (const company of [alex, kim, alex2]) profileLogins(company);
  const id = (company: typeof app) => localProfile(company)!.id;
  assert.equal(id(isa), 'legacy', 'the first company\'s person keeps the old plan store');
  assert.equal(id(alex), id(alex2), 'one person, one profile');
  assert.equal(new Set([id(isa), id(alex), id(kim)]).size, 3, 'three persons, three profiles');
  assert.notEqual(profileLogins(alex), old);
  const entries = (from: typeof app) => profileEntries(from, listCompanies(from));
  assert.deepEqual(entries(isa).map(({ profile }) => profile?.name), ['Isa', 'Alex Lane', 'Kim', 'Alex Lane']);

  const studio = other(createForProfile(alex, entries(alex), { company: 'Studio', profileId: id(alex) }));
  assert.deepEqual(localProfile(studio), { id: id(alex), name: 'Alex Lane', username: 'alex.lane' });
  saveProfile(alex, 'Stan Hees');
  for (const company of [alex, alex2, studio]) assert.equal(localProfile(company)!.username, 'stan.hees', 'no id behind the name');
  assert.deepEqual([localProfile(isa)!.name, localProfile(kim)!.name], ['Isa', 'Kim'], 'no other person is renamed');
  for (const [company, name] of [[isa, 'Isa'], [kim, 'Kim'], [alex2, 'Stan Hees']] as const) {
    followProfile(company, (pushed) => assert.equal(pushed, name), assert.fail)();
  }
});

test('the first start binds every old company at once: a rename before another one starts does not split it off', () => {
  const { app, other, dir } = fixture('rename-first');
  const old = profileLogins(app);
  saveProfile(app, 'A. Lane');
  writeFileSync(path.join(app.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'A. Lane', company: 'YMAD' } })); // followProfile's push
  for (const id of ['company-2', 'company-3', 'company-4']) {
    assert.equal(profileLogins(other(id)), old, `${id} keeps the old plan store`);
    assert.equal(localProfile(other(id))?.name, 'A. Lane');
  }
  assert.equal(path.join(dir, 'logins'), old);
});

test('an old company without a name, or with the same name spelled differently, stays with the first person', () => {
  const { app, other } = fixture('spelling', ['Alex Lane', '', ' alex  LANE', 'Kim']);
  const old = profileLogins(app);
  assert.deepEqual(['company-2', 'company-3'].map((id) => profileLogins(other(id))), [old, old]);
  assert.notEqual(profileLogins(other('company-4')), old);
});

/** What 0.3.61–0.3.66 left: every old company bound to 'legacy', whoever its person was. */
function boundLegacy(label: string, names: string[]) {
  const f = fixture(label, names);
  const all = [f.app, f.other('company-2'), f.other('company-3'), f.other('company-4')];
  for (const company of all) writeFileSync(path.join(company.dataDir, '.local-profile.json'), '{"id":"legacy"}');
  return { ...f, all };
}
/** What a start leaves in this company's settings: followProfile's push, if there is one. */
function started(company: ReturnType<typeof fixture>['app']): string {
  const file = path.join(company.dataDir, 'settings.json');
  const settings = JSON.parse(readFileSync(file, 'utf8'));
  followProfile(company, (name) => { settings.profile.name = name; }, assert.fail)();
  writeFileSync(file, JSON.stringify(settings));
  return settings.profile.name;
}

test('companies of different persons already bound to "legacy": a new company and a rename never rename another person', () => {
  const { app, other, all, dir } = boundLegacy('shared', ['Isa', 'Stan Hees', ' stan  HEES', 'Kim']);
  const here = other('company-2');
  const old = all.map((company) => profileLogins(company))[0]; // the starts after the update
  const id = localProfile(here)!.id;
  const created = other(createForProfile(here, profileEntries(here, listCompanies(here)), { company: 'Teydra', profileId: id }));
  assert.deepEqual(all.map(started), ['Isa', 'Stan Hees', 'Stan Hees', 'Kim']);
  assert.equal(localProfile(created)!.name, 'Stan Hees');
  saveProfile(here, 'Stanislaus Hees');
  assert.deepEqual(all.map(started), ['Isa', 'Stanislaus Hees', 'Stanislaus Hees', 'Kim']);
  assert.equal(localProfile(created)!.name, 'Stanislaus Hees');
  saveProfile(app, 'Isa B.');
  assert.deepEqual(all.map(started), ['Isa B.', 'Stanislaus Hees', 'Stanislaus Hees', 'Kim']);
  assert.equal(old, path.join(dir, 'logins'), 'the first person keeps the plan store');
  assert.equal(profileLogins(here), path.join(old!, '.profiles', id));
  assert.equal(profileLogins(other('company-3')), profileLogins(here), 'one person, one plan store');

  // A sign-in from before stays where its account points, and stays this app's own: histories and a withdrawn plan's files can go.
  const account = { id: 'acc_1', provider: 'codex' as const, auth: 'cli' as const, home: path.join(old!, 'codex', 'acc_1') };
  assert(homeRoots({ accounts: profileLogins(here) }).includes(old!));
  assert.deepEqual(ownLoginFiles(profileLogins(here)!, account, []), [path.join(account.home, 'auth.json')]);
  assert.deepEqual(ownLoginFiles(profileLogins(here)!, { ...account, home: path.join(dir, 'codex', 'acc_1') }, []), []);
});

test('a "legacy" profile already saved under one name is one company\'s; the others, also of that name, are left alone', () => {
  const { dir, all } = boundLegacy('saved', ['Isa', 'Stan Hees', 'Stan Hees', 'Kim']);
  mkdirSync(path.join(dir, '.profiles'));
  writeFileSync(path.join(dir, '.profiles', 'legacy.json'), JSON.stringify({ id: 'legacy', name: 'Stan Hees' }));
  for (const company of all) profileLogins(company);
  assert.deepEqual(all.map(started), ['Isa', 'Stan Hees', 'Stan Hees', 'Kim']);
  // Another person, or the same one before a rename? Not known: every company keeps the store it runs in, and no one is taken for another.
  assert(all.every((company) => profileLogins(company) === path.join(dir, 'logins')));
  const ids = all.map((company) => localProfile(company)!.id);
  assert.equal(ids[1], 'legacy');
  assert.equal(new Set(ids).size, 4, 'that profile wrote its name into other companies, so the name proves nothing');
  saveProfile(all[0]!, 'Isa B.');
  saveProfile(all[1]!, 'Stanislaus Hees');
  assert.deepEqual(all.map(started), ['Isa B.', 'Stanislaus Hees', 'Stan Hees', 'Kim']);
});

test('a rename while two companies were closed, one of them joined with that profile, before the update: all keep their store, none is taken for the other', async () => {
  const { app, other, all, dir } = boundLegacy('missed-rename', ['A. Lane', 'Alex Lane', 'Alex Lane', 'A. Lane']); // 0.3.66 wrote a join like an old company
  mkdirSync(path.join(dir, '.profiles'));
  writeFileSync(path.join(dir, '.profiles', 'legacy.json'), JSON.stringify({ id: 'legacy', name: 'A. Lane', username: 'alex.lane' }));
  for (const company of all) assert.equal(profileLogins(company), path.join(dir, 'logins'), 'every company keeps its sign-ins');
  const ids = all.map((company) => localProfile(company)!.id);
  assert.equal(ids[0], 'legacy');
  assert.equal(new Set(ids).size, 4, 'the missed name may be another person\'s, the pushed one too');
  assert.deepEqual(sameProfile(app)!.others, [], 'the person\'s devices are offered only what is surely theirs');
  saveProfile(app, 'Alex L.');
  assert.deepEqual(all.map(started), ['Alex L.', 'Alex Lane', 'Alex Lane', 'A. Lane'], 'and no name goes to a company that is not');
});

test('a join is marked as this profile\'s: a rename while it is closed reaches it, whatever name it shows', () => {
  const { app, other, dir, entries } = boundLegacy('join-marked', ['Isa', 'Stan Hees', 'Stan Hees', 'Kim']);
  mkdirSync(path.join(dir, '.profiles'));
  writeFileSync(path.join(dir, '.profiles', 'legacy.json'), JSON.stringify({ id: 'legacy', name: 'Isa' }));
  const here = other('company-2');
  profileLogins(here);
  const fromStan = profileEntries(here, listCompanies(here));
  const joined = other(createForProfile(here, fromStan, { start: 'join', profileId: localProfile(here)!.id }));
  writeFileSync(path.join(joined.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'S. H.' } }));
  saveProfile(here, 'Stanislaus Hees');
  profileLogins(joined);
  assert.equal(started(joined), 'Stanislaus Hees', 'it follows the profile it was joined with');
  profileLogins(app);
  assert.equal(entries()[0]!.profile?.name, 'Isa');
});

test('settings that cannot be read at the first start: no one else\'s name goes there, and it stays on its own in the store it runs in', () => {
  const { app, other, all, dir } = boundLegacy('settings-broken', ['Isa', 'Stan Hees', 'Stan Hees', 'Kim']);
  const late = other('company-2');
  const file = path.join(late.dataDir, 'settings.json');
  const good = readFileSync(file);
  writeFileSync(file, '{');
  profileLogins(app);
  saveProfile(app, 'Isa B.');
  profileLogins(late);
  followProfile(late, assert.fail, assert.fail)();
  assert.notEqual(localProfile(late)!.name, 'Isa B.');
  writeFileSync(file, good);
  for (const company of all) profileLogins(company);
  assert.deepEqual(all.map(started), ['Isa B.', 'Stan Hees', 'Stan Hees', 'Kim']);
  assert.equal(profileLogins(late), path.join(dir, 'logins'));
  assert.equal(new Set([app, late, other('company-3')].map((company) => localProfile(company)!.id)).size, 3, 'the same name read later joins nobody');
});

test('the first company cannot be read: whose the old plan store is stays open, so nobody leaves it and nobody is renamed', () => {
  const { app, other, all, dir } = boundLegacy('first-broken', ['Isa', 'Stan Hees', 'Stan Hees', 'Kim']);
  const file = path.join(app.dataDir, 'settings.json');
  const good = readFileSync(file);
  writeFileSync(file, '{');
  profileLogins(other('company-2'));
  saveProfile(other('company-2'), 'Stanislaus Hees');
  writeFileSync(file, good);
  assert(all.every((company) => profileLogins(company) === path.join(dir, 'logins')));
  assert.deepEqual(all.map(started), ['Isa', 'Stanislaus Hees', 'Stanislaus Hees', 'Kim']);
});

test('two companies start at once: the second one uses what the first one saw, not the names after a rename', (t) => {
  const { app, other, all, dir } = boundLegacy('at-once', Array(4).fill('Alex Lane'));
  const real = fs.mkdirSync;
  const restore = () => { fs.mkdirSync = real; syncBuiltinESMExports(); };
  t.after(restore);
  let met = false;
  /** company-2 is about to open the PC's record, which is not there yet; the first company starts and is renamed before it goes on. */
  fs.mkdirSync = ((folder: string, options: never) => {
    if (path.basename(String(folder)) === '.profiles') {
      restore();
      met = true;
      profileLogins(app);
      saveProfile(app, 'A. Lane');
      started(app);
    }
    return real(folder, options);
  }) as typeof fs.mkdirSync;
  syncBuiltinESMExports();
  profileLogins(other('company-2'));
  assert(met, 'the other start came in between');
  assert(all.every((company) => profileLogins(company) === path.join(dir, 'logins')));
  assert.deepEqual(all.map(started), Array(4).fill('A. Lane'));
});

test('a company whose binding cannot be written stops no other company\'s start', (t) => {
  const { app, other, dir } = boundLegacy('unwritable', ['Isa', 'Stan Hees', 'Kim', 'Kim']);
  const folder = other('company-3').dataDir;
  const file = path.join(folder, '.local-profile.json');
  chmodSync(file, 0o444); // Windows
  chmodSync(folder, 0o555); // elsewhere
  t.after(() => { chmodSync(folder, 0o755); chmodSync(file, 0o644); });
  assert.equal(profileLogins(app), path.join(dir, 'logins'));
  assert.notEqual(profileLogins(other('company-2')), path.join(dir, 'logins'));
  assert.equal(readFileSync(file, 'utf8'), '{"id":"legacy"}', 'nobody writes into another company');
  assert.equal(localProfile(other('company-3'))!.id, localProfile(other('company-4'))!.id);
});

test('persons are told apart once: a company made for a profile, or closed during a rename, stays linked', () => {
  const { app, other, all, entries } = boundLegacy('linked', ['Alex Lane', 'Alex Lane', 'Alex Lane', 'Kim']);
  const linked = other('company-3');
  profileLogins(app);
  writeFileSync(path.join(linked.dataDir, '.local-profile.json'), '{"id":"legacy","company":"ORENDA"}'); // made for this profile
  writeFileSync(path.join(linked.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'A. L.', company: 'ORENDA' } }));
  const joined = other(createForProfile(app, entries(), { start: 'join', profileId: 'legacy' }));
  writeFileSync(path.join(joined.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'Alex Lane' } }));
  saveProfile(app, 'Alex Berger'); // every other company is closed
  for (const company of [...all, joined]) profileLogins(company);
  assert.deepEqual([...all, joined].map(started), ['Alex Berger', 'Alex Berger', 'Alex Berger', 'Kim', 'Alex Berger']);
});

test('without a name in the first company the first named one keeps the old plan store; an unreadable one stops nobody', () => {
  const names = ['', 'Stan Hees', 'Kim', 'Stan Hees'];
  const bound = boundLegacy('nameless', names);
  const unbound = fixture('nameless-unbound', names);
  for (const { app, other, dir } of [bound, unbound]) {
    const logins = [app, other('company-2'), other('company-3'), other('company-4')].map((company) => profileLogins(company));
    const old = path.join(dir, 'logins');
    assert.deepEqual(logins.map((root) => root === old), [true, true, false, true]);
  }
  const broken = boundLegacy('unreadable', ['Isa', 'Stan Hees', 'Kim', 'Kim']);
  writeFileSync(path.join(broken.other('company-2').dataDir, '.local-profile.json'), '{');
  profileLogins(broken.app);
  assert.notEqual(localProfile(broken.other('company-3'))!.id, 'legacy');
  assert.throws(() => profileLogins(broken.other('company-2')));
  const damaged = boundLegacy('damaged', ['Isa', 'Stan Hees', 'Isa', 'Isa']);
  mkdirSync(path.join(damaged.dir, '.profiles'));
  writeFileSync(path.join(damaged.dir, '.profiles', 'legacy.json'), '{');
  const ids = damaged.all.map((company) => profileLogins(company) === path.join(damaged.dir, 'logins'));
  assert.deepEqual(ids, [true, true, true, true], 'an unreadable saved profile stops no start and splits nobody off');
  assert.equal(localProfile(damaged.other('company-2'))!.name, 'Stan Hees');
});

test('a new name from another PC renames the account only where this company ran under that account\'s name', () => {
  const { app, other } = fixture('renamed', ['Alex Lane', 'Alex Lane', 'Kim', 'Alex Lane']);
  for (const company of [app, other('company-2'), other('company-3'), other('company-4')]) profileLogins(company);
  saveProfile(app, 'Alex Lane');
  renamedElsewhere(other('company-2'), 'Isa', 'Isa B.'); // it showed somebody else
  renamedElsewhere(app, undefined, 'Nobody');
  renamedElsewhere(app, 'Alex Lane', ' ');
  assert.equal(localProfile(app)!.name, 'Alex Lane');
  renamedElsewhere(other('company-2'), 'Alex Lane', 'A. Lane');
  assert.deepEqual([app, other('company-2'), other('company-3'), other('company-4')].map((company) => localProfile(company)!.name), ['A. Lane', 'A. Lane', 'Kim', 'A. Lane']);
});

test('choose an existing profile or a separate one before startup; reject empty and unknown selections', () => {
  const { app, other, entries } = fixture('create');
  const old = profileLogins(app);
  const profileId = localProfile(app)!.id;
  assert.throws(() => createForProfile(app, entries(), { company: '   ', profileId }));
  assert.throws(() => createForProfile(app, entries(), { company: 'Studio', profileId: 'absent' }));
  assert.throws(() => createForProfile(app, entries(), { company: 'Studio', name: '' }));
  assert.equal(entries().length, 4);
  const reuse = other(createForProfile(app, entries(), { company: 'Studio', profileId }));
  assert.equal(profileLogins(reuse), old);
  const stop = followProfile(reuse, (name, company) => assert.deepEqual([name, company], ['Alex Lane', 'Studio']), assert.fail);
  stop();
  const separate = other(createForProfile(app, entries(), { company: 'New', name: 'Jamie' }));
  const fresh = profileLogins(separate);
  assert.notEqual(fresh, old);
  assert.notEqual(localProfile(separate)?.id, profileId);
  const second = other(createForProfile(app, entries(), { company: 'Second', profileId: localProfile(separate)!.id }));
  assert.equal(profileLogins(second), fresh);
  assert.equal(localProfile(second)?.name, 'Jamie');
});

const CALENDAR = `CREATE TABLE devices(name TEXT, self INTEGER, revoked_at INTEGER, kind TEXT, allow TEXT);
      CREATE TABLE calendar_sources(id TEXT, visible INTEGER);
      CREATE TABLE calendar_events(id TEXT, owner_id TEXT, kind TEXT, start_at INTEGER, end_at INTEGER, source_id TEXT, title TEXT, external_id TEXT);`;

test('third review 4: once the person joined a company to their profile, their devices are offered it and the calendar takes it in – and nobody else\'s', async () => {
  const { app, other } = fixture('joined', ['Alex Lane', 'Alex Lane', 'A. Lane', 'Kim']);
  const all = [app, ...[2, 3, 4].map((n) => other('company-' + n))];
  for (const [i, { dataDir }] of all.entries()) {
    const db = new DatabaseSync(path.join(dataDir, 'workforce.db'));
    db.exec(`${CALENDAR} INSERT INTO calendar_events VALUES ('a','human','event',1,5,'local','Of ${i + 1}',NULL)`);
    db.close();
  }
  all.forEach(profileLogins);
  const reach = () => {
    const shown = all.map((company) => personalCalendar(company, { events: [], tasks: [], staleSources: [], tz: 'UTC' }, 0, 7).events.map((event) => event.title).sort());
    return { offered: sameProfile(app)!.others.map((entry) => entry.folder).sort(), calendar: shown };
  };
  assert.deepEqual(reach(), { offered: ['company-2'], calendar: [['Of 2'], ['Of 1'], [], []] });
  await createHandlerTable().get('profiles.join')!.handler({ profileId: localProfile(app)!.id } as never, {
    scope: { kind: 'owner', person: true, desktop: true }, services: { host: { app: other('company-3') }, settings: { update() {} } },
  } as never);
  assert.deepEqual(reach(), { offered: ['company-2', 'company-3'], calendar: [['Of 2', 'Of 3'], ['Of 1', 'Of 3'], ['Of 1', 'Of 2'], []] });
});

test('personal calendar shows only visible events of the same local person, read-only and once on desktop and the same user’s phone', async (t) => {
  const { app, other, entries } = fixture('calendar');
  profileLogins(app);
  const separate = other(createForProfile(app, entries(), { company: 'Private', name: 'Jamie' }));
  for (const source of [other('company-2'), other('company-3'), separate]) {
    const db = new DatabaseSync(path.join(source.dataDir, 'workforce.db'));
    db.exec(`${CALENDAR}
      INSERT INTO calendar_sources VALUES ('off',0),('on',1);
      INSERT INTO calendar_events VALUES
        ('a','human','event',1,5,'on','Personal','one'), ('b','human','event',1,5,'on','Duplicate','one'),
        ('c','human','event',1,5,'off','Hidden',NULL), ('d','human','todo',1,5,'local','Task',NULL),
        ('e','company','event',1,5,'local','Company',NULL), ('f','someone','event',1,5,'local','Other',NULL),
        ('g','human','event',8,9,'local','Outside',NULL), ('h','human','event',1,5,'local','Local',NULL)`);
    if (source.dataDir.endsWith('company-3')) {
      db.exec(`INSERT INTO devices VALUES ('Work PC', 0, NULL, 'pc', '{"joinedAs":"employee"}');
        UPDATE calendar_events SET title = 'Employer', external_id = NULL;`);
    }
    db.close();
  }
  const list = personalCalendar(app, { events: [], tasks: [], staleSources: [], tz: 'UTC' }, 0, 7);
  assert.deepEqual(list.events.map((event) => event.title), ['Personal', 'Local']);
  assert(list.events.every((event) => event.readOnly && event.notes?.includes('Company 2') && event.sourceId === 'local'));

  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  Object.assign(f.services.host, { app });
  Object.assign(f.services, { numbers: {
    self: () => ({ user: 1, device: 1 }),
    deviceByRef: (id: string) => id === 'unknown' ? undefined : { kind: 'phone', user: id === 'mine' ? 1 : 2 },
  } });
  createCalendar(f.services);
  const read = async (deviceId: string, secure = true) => {
    const phone = new TestClient(f.server, { kind: 'device', deviceId, secure });
    const result = await phone.call<typeof list>('calendar.list', { from: 0, to: 7 });
    return result.events.map(({ title, readOnly }) => [title, readOnly]);
  };
  assert.deepEqual(await read('mine'), [['Personal', true], ['Local', true]]);
  assert.deepEqual(await read('another-ceo'), []);
  assert.deepEqual(await read('unknown'), []);
  assert.deepEqual(await read('mine', false), []);
});

test('Connect binds the chosen local profile before join starts, without a company name or a live profile swap', async () => {
  const { app, other, entries } = fixture('join');
  const join = createHandlerTable().get('profiles.createCompany')!;
  const opened: string[] = [];
  const host = { app, async openCompany({ id, create, start }: { id: string; create: boolean; start: string }) {
    assert.equal(create, true);
    assert.equal(start, 'join');
    const target = other(id);
    const stop = followProfile(target, (name, company) => {
      assert.equal(company, undefined);
      opened.push(name);
    }, assert.fail);
    stop();
    return { ok: true, id };
  } };
  const submit = async (input: unknown, desktop = true) => join.handler(input as never, {
    scope: { kind: 'owner', person: true, desktop }, services: { host },
  } as never) as Promise<{ id: string }>;
  const profileId = localProfile(app)!.id;
  await assert.rejects(submit({ start: 'join', profileId }, false));
  await assert.rejects(submit({ start: 'join', profileId: 'absent' }));
  await assert.rejects(submit({ start: 'join', name: '' }));
  await assert.rejects(submit({ start: 'join', company: 'Mistake', profileId }));
  await assert.rejects(submit({ profileId }));
  assert.equal(entries().length, 4);
  const old = await submit({ start: 'join', profileId });
  const fresh = await submit({ start: 'join', name: 'Jamie' });
  assert.deepEqual(opened, ['Alex Lane', 'Jamie']);
  assert.equal(profileLogins(other(old.id)), profileLogins(app));
  assert.notEqual(profileLogins(other(fresh.id)), profileLogins(app));
  assert.equal(localProfile(app)!.id, profileId);
});

test('the code typed under "+" › Connect goes along to the new company: handed over once, and only a whole code with a join', async () => {
  const { app, other, entries } = fixture('handed');
  const join = createHandlerTable().get('profiles.createCompany')!;
  const host = { app, openCompany: async ({ id }: { id: string }) => ({ ok: true, id }) };
  const submit = async (input: unknown) => join.handler(input as never, {
    scope: { kind: 'owner', person: true, desktop: true }, services: { host },
  } as never) as Promise<{ id: string }>;
  const profileId = localProfile(app)!.id;
  await assert.rejects(submit({ start: 'join', profileId, code: '482913070' }), /typo/);
  await assert.rejects(submit({ company: 'Mistake', profileId, code: '482913076' }));
  assert.equal(entries().length, 4, 'nothing refused leaves a folder');
  const { id } = await submit({ start: 'join', profileId, code: 'https://openautark.com/pair/#482913076' });
  const made = other(id);
  assert.equal(handedCode(made), '482913076');
  dropHandedCode(made);
  assert.equal(handedCode(made), undefined);
  assert.equal(localProfile(made)!.id, profileId, 'the profile stays bound');
  dropHandedCode(made);
  assert.equal(handedCode(app), undefined);

  const link = `https://openautark.com/pair/#${Buffer.alloc(32, 7).toString('base64url')}#482913076`;
  assert.equal(handedCode(other((await submit({ start: 'join', profileId, code: link })).id)), link, 'a link that names its company goes along whole');
  await assert.rejects(submit({ start: 'join', profileId, code: link.replace('#482913076', '#4829') }), /not complete/);
});

test('a company made to connect that joins another profile of the same user still connects, with its code', () => {
  const { app, other, entries } = fixture('handed-join');
  const made = other(createForProfile(app, entries(), { start: 'join', name: 'Jamie', code: '482913076', own: true }));
  const profileId = localProfile(app)!.id;
  assert.notEqual(localProfile(made)!.id, profileId);
  joinProfile(made, entries(), profileId);
  assert.equal(localProfile(made)!.id, profileId);
  assert.equal(madeToJoin(made), true);
  assert.equal(handedCode(made), '482913076');
});

test('a company made to connect cannot switch to another registered user, and keeps its handoff', () => {
  const { app, other, entries } = fixture('handed-other-user');
  const made = other(createForProfile(app, entries(), { start: 'join', name: 'Jamie', code: '482913076' }));
  const theirId = localProfile(made)!.id;
  assert.notEqual(theirId, localProfile(app)!.id);
  assert.throws(() => joinProfile(made, entries(), localProfile(app)!.id), { code: 'not_found' });
  assert.throws(() => joinProfile(app, entries(), theirId), { code: 'not_found' });
  assert.equal(localProfile(made)!.id, theirId);
  assert.equal(madeToJoin(made), true);
  assert.equal(handedCode(made), '482913076');
});

test('a company made to connect still opens there after a restart without --start=join, until its first run moves on', () => {
  const { app, other, entries } = fixture('restart');
  const start = (made: typeof app, step: string) => withOwnFacts({
    host: { app: made }, settings: { get: () => ({ onboarding: { step } }) }, db: {},
  } as never, [{ id: null, label: 'Made', folder: 'made', current: true }])[0]!.start;
  const profileId = localProfile(app)!.id;
  const joining = other(createForProfile(app, entries(), { start: 'join', profileId, code: '482913076' }));
  dropHandedCode(joining);
  assert.equal(start(joining, 'tour'), 'join', 'also once its code went out');
  assert.equal(start(joining, 'ai'), undefined, 'the person sets up a company of their own there instead');
  assert.equal(start(joining, 'done'), undefined);
  assert.equal(start(other(createForProfile(app, entries(), { company: 'Fresh', profileId })), 'tour'), undefined);
});

test('one accepted phone: explicit siblings only, one ticket each, scoped to this profile and never reusable', async () => {
  const { app, other, entries } = fixture('phone');
  const unrelated = createForProfile(app, entries(), { name: 'Someone else', company: 'Separate' });
  assert.throws(() => linkProfile(app, [unrelated]), /Approve/);
  const info = { id: 'dev_1234567890', pub: Buffer.alloc(32, 1).toString('base64url'), kind: 'phone' as const, addresses: [], name: 'Phone' };
  const tickets: string[] = [];
  const results = await linkProfile(app, ['company-2', 'company-3'], undefined, async (dir, method, params) => {
    const { ticket, folder } = params as { ticket: string; folder: string };
    tickets.push(ticket);
    assert.equal(method, 'profiles.linkPhone');
    if (dir === other('company-3').dataDir) throw new Error('offline');
    assert.throws(() => takePhone(ticket, 'company-4'), /Approve/);
    const approved = await approvedPhone(other('company-2'), ticket, folder, async (source, op, args) => {
      assert.equal(source, app.dataDir);
      assert.equal(op, 'profiles.takePhone');
      assert.deepEqual(args, { ticket, folder: 'company-2' });
      return takePhone(ticket, 'company-2');
    });
    assert.throws(() => takePhone(ticket, 'company-2'), /Approve/);
    assert.equal(approved.later, undefined, 'a fresh Accept, not a tap');
    return { grant: approved.phone };
  })(info);
  assert.equal(new Set(tickets).size, 2);
  assert.throws(() => takePhone(tickets[1], 'company-3'), /Approve/);
  assert.notEqual((results[0] as typeof info).id, info.id);
  assert.deepEqual(results, [{ ...info, id: (results[0] as typeof info).id }, null]);
});

test('a chosen company that has ended is started for the phone, also when another program has its old process number; one that runs is not', async (t) => {
  const { app, other } = fixture('phone-old-number');
  const info = { id: 'dev_1234567890', pub: Buffer.alloc(32, 1).toString('base64url'), kind: 'phone' as const, addresses: [], name: 'Phone' };
  const listening = async () => {
    const server = createServer((socket) => { socket.on('error', () => {}); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    return { server, port: (server.address() as AddressInfo).port };
  };
  const says = (dir: string, port: number) => writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port, token: 'test', pid: process.pid })); // this process lives, as the other program does
  const ended = other('company-2').dataDir;
  const up = other('company-3').dataDir;
  const [gone, runs, next] = [await listening(), await listening(), await listening()];
  t.after(() => { runs.server.close(); next.server.close(); });
  await new Promise((resolve) => { gone.server.close(resolve); });
  says(ended, gone.port);
  says(up, runs.port);
  assert.equal(companyRuns(ended), true, 'by its process number alone it looks as if it ran');
  const opened: unknown[] = [];
  const asked: Array<{ dir: string; up: boolean }> = [];
  const grants = await linkProfile(app, ['company-2', 'company-3'], async (input) => {
    opened.push(input);
    setTimeout(() => says(ended, next.port), 300); // the app answers at once, the company is up a little later
  }, async (dir) => {
    asked.push({ dir, up: await companyAnswers(dir) });
    return { grant: { dir } };
  })(info);
  assert.deepEqual(opened, [{ id: 'company-2', background: true }], 'only the one that has ended is started, and no window comes up');
  assert.deepEqual(asked.sort((a, b) => a.dir.localeCompare(b.dir)), [{ dir: ended, up: true }, { dir: up, up: true }], 'and asked once it answers');
  assert.deepEqual(grants, [{ dir: ended }, { dir: up }]);
});

test('a company whose next run takes its old port is asked for the phone only once that run has written its own token', async (t) => {
  const { app, other } = fixture('phone-old-port');
  const info = { id: 'dev_1234567890', pub: Buffer.alloc(32, 1).toString('base64url'), kind: 'phone' as const, addresses: [], name: 'Phone' };
  const { dataDir: dir } = other('company-2');
  const file = path.join(dir, RUNTIME_FILE);
  const server = createServer((socket) => { socket.on('error', () => {}); });
  const listen = (port: number) => new Promise<void>((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  await listen(0);
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => { server.close(resolve); });
  t.after(() => server.close());
  const says = (token: string) => writeFileSync(file, JSON.stringify({ port, token, pid: process.pid })); // this process lives, as the program with the old number does
  says('old');
  const grants = await linkProfile(app, ['company-2'], async () => {
    await listen(port);
    setTimeout(() => says('new'), 1_000); // a busy PC: it listens, and its runtime.json comes later
  }, async () => ({ grant: { token: (JSON.parse(readFileSync(file, 'utf8')) as { token: string }).token } }))(info);
  assert.deepEqual(grants, [{ token: 'new' }], 'the old one is refused, and the phone would miss this company');
});

test('a phone that cancels before a sibling is asked, or before it takes its ticket, is added to no further company', async () => {
  const { app, other } = fixture('phone-cancel');
  const info = { id: 'dev_1234567890', pub: Buffer.alloc(32, 1).toString('base64url'), kind: 'phone' as const, addresses: [], name: 'Phone' };
  let wanted = false;
  const called: string[] = [];
  const link = linkProfile(app, ['company-2'], undefined, async (_dir, _method, params) => {
    const { ticket, folder } = params as { ticket: string; folder: string };
    called.push(ticket);
    wanted = false; // Back on the phone, between the question to the sibling and its storing
    const approved = await approvedPhone(other('company-2'), ticket, folder, async () => takePhone(ticket, 'company-2'));
    return { grant: approved.phone };
  });
  assert.deepEqual(await link(info, () => wanted), [null]);
  assert.equal(called.length, 0, 'not even asked');
  wanted = true;
  assert.deepEqual(await link(info, () => wanted), [null]);
  assert.equal(called.length, 1);
});

test('a tap on a linked phone reaches a company made later in the same profile, by a ticket of its own; one that refuses gives nothing', async () => {
  const f = fixture('later', ['Isa', 'Alex Lane', 'Alex Lane', 'Kim']); // the layout before profiles: nothing bound yet
  const here = f.other('company-2');
  profileLogins(here); // the start after the update
  const made = createForProfile(here, profileEntries(here, listCompanies(here)), { company: 'Studio', profileId: localProfile(here)!.id });
  createForProfile(here, profileEntries(here, listCompanies(here)), { company: 'Private', name: 'Alex Lane' }); // same name, own account
  const others = sameProfile(here)!.others;
  assert.deepEqual(others.map((entry) => entry.folder).sort(), ['company-3', made].sort(), 'not Isa, Kim or a separate account of the same name');
  assert.deepEqual(sameProfile(f.app)!.others, [], 'and the other way round');

  const pub = Buffer.alloc(32, 7).toString('base64url');
  const mark = Buffer.alloc(32, 8).toString('base64url');
  const admits = (async (dir: string, method: string, params: unknown) => {
    assert.equal(method, 'profiles.linkLater', 'an older sibling does not know it and admits nobody');
    const { ticket, folder } = params as { ticket: string; folder: string };
    const approved = await approvedPhone(f.other(path.basename(dir)), ticket, folder, (async (source: string, _op: string, args: { ticket: string; folder: string }) => {
      assert.equal(source, here.dataDir);
      return takePhone(args.ticket, args.folder);
    }) as never);
    return { grant: { company: path.basename(dir), ...approved } };
  }) as never;
  const later = { person: 'Alex Lane', key: 'k' };
  const got = await Promise.all(others.map((entry) => grantPhone(here, entry, { name: 'Pixel', pub }, later, mark, admits))) as Array<{ company: string; phone: { id: string; pub: string; name: string }; later: unknown; about: unknown }>;
  for (const { phone, later: heard, about } of got) assert.deepEqual([phone.pub, phone.name, heard, about], [pub, 'Pixel', later, { mark }]);
  assert.equal(new Set(got.map(({ phone }) => phone.id)).size, 2, 'an own row id per company');
  assert.equal(await grantPhone(here, others[0]!, { name: 'Pixel', pub }, later, mark, (async () => { throw new Error('refused'); }) as never), null);
});

test('only a live device listed for this PC\'s own person speaks for them', () => {
  const key = Buffer.alloc(32, 7).toString('base64url');
  const numbersOf = (phone?: { user: number; removedAt?: number }) => ({ self: () => ({ user: 1, device: 1 }), deviceByKey: (asked: string) => (asked === key ? phone : undefined) }) as unknown as Numbers;
  assert.equal(ownerOf(numbersOf({ user: 1 }), key), 1);
  assert.equal(ownerOf(numbersOf({ user: 2 }), key), undefined, 'an employee\'s phone');
  assert.equal(ownerOf(numbersOf({ user: 1, removedAt: 5 }), key), undefined, 'a removed phone');
  assert.equal(ownerOf(numbersOf(), key), undefined, 'an unknown phone');
  assert.equal(ownerOf(numbersOf({ user: 1 }), undefined), undefined);
  assert.equal(ownerOf(undefined, key), undefined);
});
