// Several persons on one PC: whose a company, a sign-in and its history are, also after rows, names, folders or
// companies are gone. Each test is one finding of the second review of the profile names (18.12.2026).
// Owns: these assertions only, on made-up companies in a temp folder. Never: a real company, CLI or login.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { personLogins, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { DismissedLogins } from '../../../src/runtime/accounts/dismissed.ts';
import { claimDefault, claimHome, usedByAnotherPerson } from '../../../src/runtime/accounts/home-access.ts';
import { loginsKind } from '../../../src/runtime/devices/sync/kinds/logins.ts';
import { droppedLoginFiles } from '../../../src/runtime/devices/sync/login-cleanup.ts';
import { TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { createForProfile, followProfile, localProfile, profileEntries, profileLogins, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { harness, row, type HarnessOptions } from '../accounts/harness.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-owners-'));
const open: Db[] = [];
after(() => { for (const db of open) db.close(); rmSync(tmp, { recursive: true, force: true }); });

/** One PC with a started company per name, each bound the way 0.3.66 left it (undefined: no settings file). */
function pc(label: string, names: Array<string | undefined>) {
  const first = path.join(tmp, label, 'Autark');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const logins = path.join(dir, 'logins');
  const company = (n: number) => ({ dataDir: n === 1 ? first : path.join(dir, `company-${n}`), companies });
  const settings = (n: number, name?: string) => writeFileSync(path.join(company(n).dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
  const book = (n: number, homes: Array<string | undefined>) => { // undefined: in the CLI's default home
    const db = new Db(path.join(company(n).dataDir, 'workforce.db'));
    migrate(db);
    const repo = new AccountRepo(db);
    for (const { id } of repo.list()) repo.remove(id);
    for (const home of homes) repo.save(row(home ? path.basename(home) : 'acc_default', { provider: 'claude', auth: 'cli', ...(home ? { home } : {}) }));
    db.close();
  };
  const home = (id: string) => {
    const at = path.join(logins, 'claude', id);
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, '.credentials.json'), '{"claudeAiOauth":{"accessToken":"a","refreshToken":"r","expiresAt":1793900000000}}');
    writeFileSync(path.join(at, '.autark-login.json'), JSON.stringify({ email: `${id}@example.com` }));
    return at;
  };
  for (const [i, name] of names.entries()) {
    mkdirSync(company(i + 1).dataDir, { recursive: true });
    if (name !== undefined) settings(i + 1, name);
    writeFileSync(path.join(company(i + 1).dataDir, '.local-profile.json'), '{"id":"legacy"}');
    book(i + 1, []);
  }
  const start = (n: number) => profileLogins(company(n))!;
  const offered = (n: number) => personLogins(start(n), company(n)).map((login) => login.id).sort();
  const person = (n: number) => localProfile(company(n))!.id;
  const bindingOf = (n: number) => JSON.parse(readFileSync(path.join(company(n).dataDir, '.local-profile.json'), 'utf8')) as { id: string; storeId?: string };
  const entries = (n: number) => profileEntries(company(n), listCompanies(company(n)));
  return { dir, logins, company, settings, book, home, start, offered, person, bindingOf, entries };
}
/** A name was saved before the update: who the other names are stays unclear, so everybody stays in the old plan store. */
const savedLegacy = (dir: string, name: string) => {
  mkdirSync(path.join(dir, '.profiles'), { recursive: true });
  writeFileSync(path.join(dir, '.profiles', 'legacy.json'), JSON.stringify({ id: 'legacy', name }));
};

test('finding 1: persons who share the old plan store are not one person – no common id, no offered sign-in', () => {
  const p = pc('one-store', ['Isa', 'Stan Haas', 'Stan Haas']);
  savedLegacy(p.dir, 'Isa');
  const stans = p.home('acc_stan');
  p.book(2, [stans]);
  assert.deepEqual([1, 2, 3].map(p.start), Array(3).fill(p.logins), 'nobody loses the store their accounts point to');
  assert.equal(new Set([1, 2, 3].map(p.person)).size, 3, 'calendar, phone and picker compare this id');
  assert.deepEqual([1, 2, 3].map(p.offered), [[], ['acc_stan'], []], 'a name alone gives company 3 nothing once the old profile was saved');
});

test('finding 2: a home stays its person\'s after the last row, and after the company itself, is gone', () => {
  const p = pc('last-row', ['Isa', 'Stan Haas', 'Stan Haas']);
  const stans = p.home('acc_stan');
  p.book(2, [stans]);
  for (const n of [1, 2, 3]) p.start(n);
  p.book(2, []);
  assert.deepEqual(p.offered(1), [], 'no row left is no reason to give it to the first person');
  assert.deepEqual(p.offered(3), ['acc_stan']);
  rmSync(p.company(2).dataDir, { recursive: true });
  assert.deepEqual(p.offered(1), []);
  assert.deepEqual(p.offered(3), ['acc_stan']);
});

test('finding 2: a sign-in no readable company names is unknown, and unknown is offered to nobody', () => {
  const p = pc('orphan', ['Isa', 'Stan Haas']);
  p.home('acc_loose');
  p.book(2, [p.home('acc_stan')]);
  const db = path.join(p.company(2).dataDir, 'workforce.db');
  renameSync(db, db + '.away');
  assert.deepEqual(p.offered(1), []);
  renameSync(db + '.away', db);
  assert.deepEqual(p.offered(1), []);
  assert.deepEqual(p.offered(2), ['acc_stan'], 'its own company keeps it');
});

test('finding 3: a home another person ever used, or of unknown use, is not purged and keeps its files', () => {
  const p = pc('history', ['Isa', 'Stan Haas']);
  const [both, loose] = [p.home('acc_both'), p.home('acc_loose')];
  p.book(1, [both]);
  p.book(2, [both]);
  for (const n of [1, 2]) p.start(n);
  p.book(2, []);
  assert.equal(usedByAnotherPerson(p.company(1), both), true, 'his transcripts are still in it');
  assert.equal(usedByAnotherPerson(p.company(1), loose), true);
  for (const home of [both, loose]) {
    assert.deepEqual(droppedLoginFiles(p.company(1), p.logins, { id: path.basename(home), provider: 'claude', auth: 'cli', home }, []), [], 'not proven to be a copy sync wrote');
  }
});

test('finding 3: a new sign-in never goes into a folder that is another person\'s or nobody\'s known; the own one is found again', () => {
  const p = pc('claim', ['Isa', 'Stan Haas']);
  savedLegacy(p.dir, 'Isa'); // both in one plan store
  for (const n of [1, 2]) p.start(n);
  const claim = (n: number, id: string, synced = false) => claimHome(p.company(n), p.logins, 'claude', id, synced);
  const isas = claim(1, 'acc_same', true);
  assert.equal(isas, path.join(p.logins, 'claude', 'acc_same'));
  p.home('acc_same');
  assert.equal(claim(1, 'acc_same', true), isas);
  const apart = (id: string) => path.join(p.logins, '.profiles', p.person(2), 'claude', id);
  assert.equal(claim(2, 'acc_same'), apart('acc_same'));
  p.home('acc_loose');
  assert.equal(claim(2, 'acc_loose'), apart('acc_loose'));
  const dropped = (n: number, home: string) => droppedLoginFiles(p.company(n), p.logins, { id: 'acc_same', provider: 'claude', auth: 'cli', home }, []);
  assert.notDeepEqual(dropped(1, isas), [], 'the copy sync made for her alone can go');
  assert.deepEqual(dropped(2, isas), []);
  assert.deepEqual(dropped(2, apart('acc_same')), [], 'his own sign-in, no copy');
});

test('finding 4: the picker has one entry per shown person, and creates the company for exactly that one', () => {
  const p = pc('picker', ['Isa', 'Stan Haas', 'Kim']);
  savedLegacy(p.dir, 'Isa');
  for (const n of [1, 2, 3]) p.start(n);
  const shown = p.entries(1).map(({ profile }) => profile!);
  assert.equal(new Set(shown.map(({ id }) => id)).size, 3);
  for (const { id, name } of shown) {
    const made = { ...p.company(1), dataDir: path.join(p.dir, createForProfile(p.company(1), p.entries(1), { company: 'New', profileId: id })) };
    assert.deepEqual([localProfile(made)!.id, localProfile(made)!.name], [id, name]);
    assert.equal(profileLogins(made), p.logins, 'and it gets the plan store of that person');
  }
});

test('finding 5: a missing, blank or malformed name proves nobody – the company is on its own, and a name it gets later joins it to no one either', () => {
  for (const [label, text] of [['missing', undefined], ['blank', '{"profile":{"name":"  "}}'], ['malformed', '{"profile":{"name":7}}']] as const) {
    const p = pc('name-' + label, ['Isa', undefined, 'Stan Haas']);
    if (text) writeFileSync(path.join(p.company(2).dataDir, 'settings.json'), text);
    const own = p.home('acc_late');
    p.book(2, [own]);
    p.book(1, [p.home('acc_isa')]);
    for (const n of [1, 2, 3]) p.start(n);
    assert.equal(p.start(2), p.logins);
    assert(![p.person(1), p.person(3)].includes(p.person(2)), `${label}: nobody's calendar or phone`);
    assert.deepEqual(p.offered(2), ['acc_late'], `${label}: what it uses today, nothing else`);
    const alone = p.bindingOf(2);
    p.settings(2, 'Stan Haas');
    p.start(2);
    assert.deepEqual(p.bindingOf(2), alone);
    assert.notEqual(p.person(2), p.person(3), `${label}: that takes the person's own word`);
    assert.deepEqual(p.offered(2), ['acc_late']);
    assert.deepEqual(p.offered(1), ['acc_isa']);
  }
});

test('finding 6: a new company in a removed one\'s folder is not taken for the old one', () => {
  const p = pc('reused', ['Isa', 'Stan Haas', 'Stan Haas']);
  p.start(1);
  const { dataDir } = p.company(2);
  renameSync(dataDir, path.join(tmp, 'reused-away')); // kept, so its file number is not given out again
  mkdirSync(dataDir);
  p.settings(2, 'Kim');
  p.book(2, []);
  writeFileSync(path.join(dataDir, '.local-profile.json'), '{"id":"legacy"}');
  for (const n of [2, 3]) p.start(n);
  assert.notEqual(p.person(2), p.person(3));
  assert.equal(localProfile(p.company(2))!.name, 'Kim');
});

test('finding 6: a damaged record changes no binding, and is not made up again from today\'s names', () => {
  const p = pc('damaged-record', ['Isa', 'Stan Haas', 'Kim']);
  p.book(3, [p.home('acc_kim')]);
  for (const n of [1, 2]) p.start(n);
  const before = [1, 2].map(p.bindingOf);
  p.settings(1, 'Kim');
  for (const file of ['owners.db', 'told-apart.json']) writeFileSync(path.join(p.dir, '.profiles', file), 'damaged '.repeat(200));
  assert.deepEqual([1, 2].map((n) => { p.start(n); return p.bindingOf(n); }), before);
  assert.equal(p.start(3), p.logins);
  assert.deepEqual(p.bindingOf(3), { id: 'legacy' }, 'who Kim is stays open');
  assert(![p.person(1), p.person(2)].includes(p.person(3)));
  assert.deepEqual([1, 2, 3].flatMap(p.offered), [], 'and no sign-in is offered to anybody');
  assert.equal(usedByAnotherPerson(p.company(3), path.join(p.logins, 'claude', 'acc_kim')), true);
  let failed = 0;
  followProfile(p.company(3), assert.fail, () => { failed++; })();
  assert.equal(failed, 1, 'the log says so');
});

test('finding 7: each person\'s binding has an id of its own that an older app reads; the plan store stands beside it', () => {
  const p = pc('old-reader', ['Isa', 'Stan Haas', 'Kim']);
  savedLegacy(p.dir, 'Isa');
  for (const n of [1, 2, 3]) p.start(n);
  assert.equal(new Set([1, 2, 3].map((n) => p.bindingOf(n).id)).size, 3, '0.3.67 compares and renames by this field alone');
  assert.deepEqual([1, 2, 3].map((n) => p.bindingOf(n).storeId), Array(3).fill('legacy'));
  const shown = '00000000-0000-4000-8000-00000000000a'; // what the version before this one wrote
  writeFileSync(path.join(p.company(2).dataDir, '.local-profile.json'), JSON.stringify({ id: 'legacy', shown }));
  assert.equal(p.start(2), p.logins);
  assert.equal(p.person(2), shown);
  assert.deepEqual(p.bindingOf(2), { id: shown, storeId: 'legacy' }, '0.3.67 would read the id written then as the shared old person');
});

test('finding 8: companies starting at once come to one person, whatever their names are a moment later', async () => {
  for (let round = 0; round < 6; round++) {
    const p = pc('race-' + round, Array(4).fill('Alex Lane'));
    const gate = new Int32Array(new SharedArrayBuffer(4));
    const workers = [1, 2, 3, 4].map((n) => new Worker(new URL('./profile-start-worker.mjs', import.meta.url), { workerData: { app: p.company(n), gate, name: `Renamed ${n}` } }));
    const ended = workers.map((worker) => new Promise<void>((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', (code) => (code ? reject(new Error(`exit ${code}`)) : resolve()));
    }));
    await Promise.all(workers.map((worker) => new Promise((resolve) => { worker.once('message', resolve); })));
    Atomics.store(gate, 0, 1);
    Atomics.notify(gate, 0);
    await Promise.all(ended);
    assert.deepEqual([1, 2, 3, 4].map(p.person), Array(4).fill('legacy'), `round ${round}`);
  }
});

test('finding 8: while the decision cannot be kept for all, no company is bound by its own look', () => {
  const p = pc('not-kept', ['Isa', 'Stan Haas', 'Stan Haas']);
  const blocked = path.join(p.dir, '.profiles');
  writeFileSync(blocked, 'no folder');
  assert.deepEqual([1, 2].map(p.start), [p.logins, p.logins]);
  assert.deepEqual([1, 2].map(p.bindingOf), [{ id: 'legacy' }, { id: 'legacy' }]);
  rmSync(blocked);
  for (const n of [1, 2, 3]) p.start(n);
  assert.equal(p.person(1), 'legacy');
  assert.equal(p.person(2), p.person(3));
  assert.notEqual(p.person(2), p.person(1));
});

test('third review 1: having run a home once is no permission for the sign-in another person makes in it later', () => {
  const p = pc('left-home', ['Isa', 'Stan Haas', 'Stan Haas']);
  const both = p.home('acc_both');
  p.book(1, [both]);
  p.book(2, [both]);
  for (const n of [1, 2, 3]) p.start(n);
  p.book(2, []); // Stan removes it; Isa signs in there with another account
  writeFileSync(path.join(both, '.credentials.json'), '{"claudeAiOauth":{"accessToken":"new","refreshToken":"new","expiresAt":1793900000000}}');
  writeFileSync(path.join(both, '.autark-login.json'), JSON.stringify({ email: 'isa.private@example.com' }));
  assert.deepEqual(p.offered(2), [], 'the company that left it');
  assert.deepEqual(p.offered(3), [], 'and his other one');
  assert.equal(usedByAnotherPerson(p.company(1), both), true, 'his past use still keeps his transcripts in it from being purged');
});

test('third review 1: a copy its PC took back is offered to no other company, also while its files are still here', async () => {
  const p = pc('withdrawn', ['Alex Lane', 'Alex Lane']);
  for (const n of [1, 2]) p.start(n);
  const copy = () => claimHome(p.company(1), p.logins, 'claude', 'acc_sync', true);
  const home = copy();
  assert.equal(p.home('acc_sync'), home);
  assert.deepEqual(p.offered(2), ['acc_sync'], 'a synced plan is the person\'s in each company');
  const h = harness({ app: p.company(1), accounts: p.logins, homeDir: path.join(p.dir, 'user') });
  h.repo.save(row('acc_sync', { provider: 'claude', auth: 'cli', home, email: 'acc_sync@example.com' }));
  await h.service.remove('acc_sync', { synced: true });
  assert(existsSync(path.join(home, '.credentials.json')), 'nothing has deleted the files');
  assert.deepEqual(p.offered(2), []);
  assert.equal(copy(), home);
  assert.deepEqual(p.offered(2), ['acc_sync'], 'sent here again, it is theirs again');
});

test('third review 1: a new sign-in never runs in a home another person has run too', async () => {
  const p = pc('new-sign-in', ['Isa', 'Stan Haas']);
  const both = p.home('acc_both');
  p.book(1, [both]);
  p.book(2, [both]);
  for (const n of [1, 2]) p.start(n);
  p.book(2, []);
  const h = harness({ app: p.company(1), accounts: p.logins, homeDir: path.join(p.dir, 'user') });
  h.repo.save(row('acc_both', { provider: 'claude', auth: 'cli', home: both, state: 'needs_login' }));
  await h.service.login('acc_both');
  const ran = h.signIns[0]?.options.env?.CLAUDE_CONFIG_DIR;
  h.signIns[0]?.child.exit(0);
  await h.settle();
  assert(ran, 'the sign-in started');
  assert.notEqual(ran, both);
  assert.equal(h.service.get('acc_both')?.home, ran, 'and the account stays on the home it signed in to');
  assert(existsSync(path.join(both, '.credentials.json')), 'the old home is left as it was');
});

for (const [label, gone, left] of [
  ['deleted', (file: string) => rmSync(file), 'bindings'], ['emptied', (file: string) => writeFileSync(file, ''), 'bindings'],
  ['deleted-marker', (file: string) => rmSync(file), 'marker'], ['emptied-marker', (file: string) => writeFileSync(file, ''), 'marker'],
] as const) {
  test(`third review 2: a ${label.split('-')[0]} record is no first start, told by the ${left} it left: names join nobody and give nobody a sign-in`, () => {
    const p = pc('lost-' + label, ['Isa', 'Stan Haas', 'Kim', 'Kim']);
    p.book(2, [p.home('acc_stan')]);
    p.book(3, [p.home('acc_kim')]);
    for (const n of left === 'bindings' ? [1, 2] : [2]) p.start(n);
    const before = [1, 2].map((n) => [p.bindingOf(n), p.person(n)] as const);
    const profiles = path.join(p.dir, '.profiles');
    gone(path.join(profiles, 'owners.db'));
    if (left === 'bindings') { for (const name of readdirSync(profiles)) if (name !== 'owners.db') rmSync(path.join(profiles, name)); } // the bindings alone
    else rmSync(p.company(2).dataDir, { recursive: true }); // no company left with a binding of this version
    const rest = left === 'bindings' ? [1, 2, 3, 4] : [1, 3, 4];
    p.settings(3, 'Stan Haas'); // today's names are not the ones first seen
    for (const n of rest) assert.equal(p.start(n), p.bindingOf(n).storeId === 'legacy' ? p.logins : path.join(p.logins, '.profiles', p.bindingOf(n).storeId!));
    if (left === 'bindings') assert.deepEqual([1, 2].map((n) => [p.bindingOf(n), p.person(n)]), before, 'who was settled stays so');
    assert.equal(new Set([...rest.map(p.person), before[1]![1]]).size, 4, 'and each unsettled company is on its own');
    assert.deepEqual([3, 4].map(p.start), [p.logins, p.logins], 'in the store it runs in');
    assert.deepEqual(rest.flatMap(p.offered), []);
    for (const id of ['acc_stan', 'acc_kim']) assert.equal(usedByAnotherPerson(p.company(3), path.join(p.logins, 'claude', id)), true, 'who else ran it is not known any more');
  });
}

test('third review 3: a name the shared old profile may have written into a company is no proof of its person', () => {
  const p = pc('overwritten', ['Isa', 'Isa', 'Stan Haas', 'Stan Haas', 'Isa']);
  savedLegacy(p.dir, 'Isa'); // a rename reached company 2, whoever its person is, and missed 3 and 4
  writeFileSync(path.join(p.company(5).dataDir, '.local-profile.json'), '{"id":"legacy","company":"Made for her"}');
  for (const n of [1, 2, 3, 4]) p.book(n, [p.home('acc_' + n)]);
  for (const n of [1, 2, 3, 4, 5]) assert.equal(p.start(n), p.logins, 'every company keeps the store it runs in');
  assert.equal(new Set([1, 2, 3, 4, 5].map(p.person)).size, 5);
  assert.equal(p.person(5), 'legacy', 'this one was made for that profile by the person\'s own choice');
  for (const n of [1, 2, 3, 4]) assert.deepEqual(p.offered(n), ['acc_' + n], 'and what it uses');
  for (const n of [1, 2, 3, 4]) assert.equal(usedByAnotherPerson(p.company(n), path.join(p.logins, 'claude', 'acc_' + (n % 4 + 1))), true);
});

test('fourth review 3: the only old company left is not joined to a profile another company was made for, until its person says so', async () => {
  const p = pc('only-old', ['Alex Lane', 'Alex Lane']);
  savedLegacy(p.dir, 'A. Lane');
  writeFileSync(path.join(p.company(2).dataDir, '.local-profile.json'), '{"id":"legacy","company":"Made for them"}');
  p.book(1, [p.home('acc_one')]);
  for (const n of [1, 2]) p.start(n);
  assert.equal(p.person(2), 'legacy', 'made for that profile by the person\'s own choice');
  assert.notEqual(p.person(1), 'legacy', 'whose the one left over is, nothing proves');
  assert.deepEqual([1, 2].map(p.offered), [['acc_one'], []]);
  assert.equal(p.start(1), p.logins, 'it keeps the store it runs in');
  await join(p.company(1), 'legacy');
  assert.deepEqual([1, 2].map(p.person), ['legacy', 'legacy']);
  assert.deepEqual([1, 2].map(p.offered), [['acc_one'], ['acc_one']]);
});

/** "This company is mine too", as the person at this PC says it in My profile. */
async function join(app: { dataDir: string }, profileId: string, desktop = true): Promise<string[]> {
  const names: string[] = [];
  await createHandlerTable().get('profiles.join')!.handler({ profileId } as never, {
    scope: { kind: 'owner', person: true, desktop }, services: { host: { app }, settings: { update: (patch: { profile: { name: string } }) => names.push(patch.profile.name) } },
  } as never);
  return names;
}

test('an agent here – named, or a `wf --data` that names none – joins a company to a profile in Trust AI mode only, and reads which profiles there are without their pictures', async () => {
  const p = pc('agent', ['Alex Lane', 'A. Lane']);
  for (const n of [1, 2]) p.start(n);
  const [alex, old] = [1, 2].map(p.person) as [string, string];
  const photo = 'data:image/jpeg;base64,AAAA';
  saveProfile(p.company(1), 'Alex Lane', photo);
  const table = createHandlerTable();
  const run = async (method: string, params: unknown, scope: object, mode: string, agent: unknown = { name: 'Ada' }) => table.get(method)!.handler(params as never, {
    scope, services: { host: { app: p.company(2) }, security: { current: () => ({ mode }) }, org: { get: () => agent }, settings: { get: () => ({ security: { mode } }), update() {} } },
  } as never);
  const ada = { kind: 'owner', agentId: 'ag_ada' };
  for (const [scope, mode, agent] of [[ada, 'secure', undefined], [ada, 'trust', { name: 'Ada', archivedAt: 1 }], [{ kind: 'owner' }, 'secure', undefined],
    [{ kind: 'owner', desktop: true }, 'secure', undefined], [{ kind: 'owner', person: true }, 'secure', undefined], [{ ...ada, guest: true }, 'trust', undefined],
    [{ kind: 'device', deviceId: 'd', secure: true }, 'trust', undefined]] as const) {
    for (const [method, params] of [['profiles.join', { profileId: alex }], ['profiles.save', { name: 'Kim' }], ['profiles.createCompany', { company: 'Own', name: 'Kim' }]] as const) {
      await assert.rejects(run(method, params, scope, mode, agent), { code: 'forbidden' }, `${method} ${JSON.stringify(scope)} ${mode}`);
    }
  }
  assert.equal(p.person(2), old, 'nothing refused moved it');
  const seen = async (mode: string, scope: object = ada) => (await run('companies.list', {}, scope, mode) as { companies: Array<{ profile?: { id: string; photo?: string } }> }).companies.map((entry) => entry.profile);
  for (const scope of [ada, { kind: 'owner' }]) {
    const inTrust = await seen('trust', scope);
    assert.ok(inTrust.some((profile) => profile?.id === alex));
    assert.ok(inTrust.every((profile) => profile?.photo === undefined), 'no picture in an agent\'s answer');
    assert.ok((await seen('secure', scope)).every((profile) => profile === undefined));
  }
  await run('profiles.join', { profileId: alex }, ada, 'trust');
  assert.deepEqual([1, 2].map(p.person), [alex, alex]);
  // CEO 20.12.2026 (2.1.63): another company's agent, whose `wf --data` here names nobody, just does it in Trust AI mode
  assert.equal((await run('profiles.save', { name: 'Alex L.' }, { kind: 'owner' }, 'trust') as { name: string }).name, 'Alex L.');
});

test('third review 4: a company that missed a rename joins its person\'s profile by their choice, with its store and its sign-ins', async () => {
  const p = pc('joined', ['Alex Lane', 'A. Lane', 'A. Lane', 'Kim']);
  for (const n of [1, 2, 3, 4]) p.book(n, [p.home('acc_' + n)]);
  const stores = [1, 2, 3, 4].map(p.start);
  const [alex, old, , kim] = [1, 2, 3, 4].map(p.person) as [string, string, string, string];
  assert.notEqual(old, alex);
  const { storeId } = p.bindingOf(2);

  assert.deepEqual(await join(p.company(2), alex), ['Alex Lane'], 'it shows that profile\'s name');
  assert.deepEqual([1, 2, 3, 4].map(p.person), [alex, alex, old, kim], 'this company only');
  assert.equal(p.bindingOf(2).storeId, storeId);
  assert.deepEqual([p.offered(1), p.offered(3), p.offered(4)], [['acc_1'], ['acc_3'], ['acc_4']], 'while company 3 is apart, what both ran is offered to neither');
  const names: string[] = [];
  followProfile(p.company(2), (name) => names.push(name), assert.fail)();
  saveProfile(p.company(1), 'Alexandra Lane');
  followProfile(p.company(2), (name) => names.push(name), assert.fail)();
  assert.deepEqual(names, ['Alex Lane', 'Alexandra Lane'], 'and follows a rename from now on');

  await join(p.company(3), alex);
  assert.deepEqual([1, 2, 3, 4].map(p.person), [alex, alex, alex, kim]);
  assert.deepEqual([1, 2, 3, 4].map(p.start), stores, 'every company keeps the folder its accounts lie in');
  for (const n of [1, 2, 3]) assert.deepEqual(p.offered(n), ['acc_1', 'acc_2', 'acc_3'], 'one person: each sign-in in each company');
  assert.deepEqual(p.offered(4), ['acc_4']);
});

test('third review 4: joining is the person\'s at this PC, for a profile that is here, and changes nothing while the record cannot be read', async () => {
  const p = pc('joined-not', ['Alex Lane', 'A. Lane']);
  for (const n of [1, 2]) p.start(n);
  const before = p.bindingOf(2);
  const alex = p.person(1);
  await assert.rejects(join(p.company(2), alex, false), /on the PC/);
  await assert.rejects(join(p.company(2), '00000000-0000-0000-0000-000000000000'), /profile on this PC/);
  await assert.rejects(join(p.company(2), p.person(2)), /another profile/);
  writeFileSync(path.join(p.dir, '.profiles', 'owners.db'), 'not a database, and long enough to be one that was damaged');
  await assert.rejects(join(p.company(2), alex), /Nothing was changed/);
  assert.deepEqual(p.bindingOf(2), before);
});

test('one person with several companies shares every sign-in, also from 0.3.66, and a second start changes nothing', () => {
  const p = pc('single', Array(3).fill('Alex Lane'));
  const homes = [p.home('acc_one'), p.home('acc_two')];
  p.book(1, [homes[0]!]);
  p.book(3, [homes[1]!]);
  for (const n of [1, 2, 3]) assert.equal(p.start(n), p.logins);
  for (const n of [1, 2, 3]) assert.deepEqual(p.offered(n), ['acc_one', 'acc_two']);
  assert.equal(usedByAnotherPerson(p.company(2), homes[0]!), false, 'histories can be deleted as before');
  const files = [1, 2, 3].map((n) => readFileSync(path.join(p.company(n).dataDir, '.local-profile.json'), 'utf8'));
  const record = readFileSync(path.join(p.dir, '.profiles', 'owners.db'));
  saveProfile(p.company(1), 'A. Lane');
  for (const n of [1, 2, 3]) p.start(n);
  assert.deepEqual([1, 2, 3].map((n) => readFileSync(path.join(p.company(n).dataDir, '.local-profile.json'), 'utf8')), files);
  assert.deepEqual(readFileSync(path.join(p.dir, '.profiles', 'owners.db')), record);
  assert(!existsSync(path.join(p.logins, '.profiles')));
});

/** The accounts of company `n` as its app runs them, on a PC whose Claude Code has a sign-in in its default home. */
function accountsOf(p: ReturnType<typeof pc>, n: number, more: HarnessOptions = {}) {
  const accounts = p.start(n);
  const db = new Db(path.join(p.company(n).dataDir, 'workforce.db'));
  open.push(db);
  const h = harness({ db, app: p.company(n), accounts, homeDir: path.join(p.dir, 'user'), realMkdir: true, ...more });
  Object.assign(h.login, { codex: false, claude: true });
  const found = async () => (await h.service.detect(true)).found!.map((offer) => offer.key);
  const signOuts = () => h.calls.filter((call) => call.args.includes('logout'));
  return { ...h, accounts, found, signOuts };
}

test('third review 5: the CLI sign-in of this PC is offered only to the person it is known to be of', async () => {
  const p = pc('default-login', ['Isa', 'Stan Haas', 'Stan Haas']);
  const all = [1, 2, 3].map((n) => accountsOf(p, n));
  for (const h of all) assert.deepEqual(await h.found(), [], 'two persons here: whose it is cannot be told');
  await assert.rejects(all[0]!.service.add({ provider: 'claude', detected: true }), { code: 'not_found' });
  assert.deepEqual(all[0]!.repo.list(), [], 'nor by adding it again');
  all[1]!.repo.save(row('acc_default', { provider: 'claude', auth: 'cli' }));
  p.start(2); // Stan runs it since before the record
  assert.deepEqual(await all[2]!.found(), ['claude:default'], 'his other company finds it');
  assert.deepEqual(await all[0]!.found(), []);
});

test('third review 5: one person on one PC finds the CLI sign-in at once, in each company, and keeps it when another person comes', async () => {
  const p = pc('one-default', ['Alex Lane', 'Alex Lane']);
  const [one, two] = [1, 2].map((n) => accountsOf(p, n)) as [ReturnType<typeof accountsOf>, ReturnType<typeof accountsOf>];
  assert.deepEqual([await one.found(), await two.found()], [['claude:default'], ['claude:default']]);
  assert.equal((await one.service.useFound('claude:default')).home, undefined);
  mkdirSync(p.company(3).dataDir); // another person's company, made here
  writeFileSync(path.join(p.company(3).dataDir, '.local-profile.json'), JSON.stringify({ id: '11111111-2222-4333-8444-555555555555', storeId: '11111111-2222-4333-8444-555555555555' }));
  assert.deepEqual(await two.found(), ['claude:default']);
  const other = accountsOf(p, 3);
  assert.deepEqual(await other.found(), []);
  const alone = pc('one-saved', ['Alex Lane']);
  savedLegacy(alone.dir, 'Alex Lane');
  assert.deepEqual(await accountsOf(alone, 1).found(), ['claude:default']);
});

for (const [label, harm] of [['damaged', (file: string) => writeFileSync(file, 'no database')], ['lost', (file: string) => rmSync(file)]] as const) {
  test(`third review 5: with a ${label} record no sign-in is offered, neither one in another company's folder nor the CLI's own`, async () => {
    const p = pc('siblings-' + label, ['Alex Lane', 'Alex Lane']);
    const old = path.join(p.company(2).dataDir, 'accounts', 'claude', 'acc_old');
    mkdirSync(path.dirname(old), { recursive: true });
    renameSync(p.home('acc_old'), old);
    writeNote(old, { signer: 'own' }); // no company lists it: only its mark says whose login it holds (accounts/signer.ts)
    const h = accountsOf(p, 1);
    p.start(2);
    assert.deepEqual((await h.found()).sort(), ['claude:acc_old', 'claude:default']);
    harm(path.join(p.dir, '.profiles', 'owners.db'));
    assert.deepEqual(await h.found(), []);
  });
}

test('third review 5: signing out of a home another person runs too leaves it and signs out this company alone', async () => {
  const p = pc('shared-sign-out', ['Isa', 'Stan Haas']);
  const both = p.home('acc_both');
  for (const n of [1, 2]) p.book(n, [both, undefined]);
  const [isa, stan] = [1, 2].map((n) => accountsOf(p, n)) as [ReturnType<typeof accountsOf>, ReturnType<typeof accountsOf>];
  for (const id of ['acc_both', 'acc_default']) {
    await isa.service.logout(id);
    const mine = isa.service.get(id)!;
    assert.equal(mine.state, 'needs_login');
    assert(mine.home && mine.home !== both, 'on a home of its own from now on');
    assert.equal(stan.service.get(id)?.state, 'ok');
  }
  assert.deepEqual(isa.signOuts(), [], 'the CLI signs nobody out');
  assert.equal(JSON.parse(readFileSync(path.join(both, '.autark-login.json'), 'utf8')).signedOut, undefined);
  assert(existsSync(path.join(both, '.credentials.json')));
  assert.deepEqual(await isa.found(), [], 'and neither is offered to her again');
});

test('third review 5: one person\'s companies still sign out together', async () => {
  const p = pc('own-sign-out', ['Alex Lane', 'Alex Lane']);
  const home = p.home('acc_own');
  for (const n of [1, 2]) p.book(n, [home]);
  const [one] = [1, 2].map((n) => accountsOf(p, n));
  await one!.service.logout('acc_own');
  assert.deepEqual(one!.signOuts().map((call) => call.options.env?.CLAUDE_CONFIG_DIR), [home]);
  assert.equal(one!.service.get('acc_own')?.home, home);
  assert.equal(typeof JSON.parse(readFileSync(path.join(home, '.autark-login.json'), 'utf8')).signedOut, 'number');
});

test('third review 5: a new sign-in replaces no CLI sign-in another person runs too', async () => {
  const p = pc('default-sign-in', ['Isa', 'Stan Haas']);
  for (const n of [1, 2]) p.book(n, [undefined]);
  const [isa] = [1, 2].map((n) => accountsOf(p, n));
  await isa!.service.login('acc_default');
  const ran = isa!.signIns[0]?.options.env?.CLAUDE_CONFIG_DIR;
  isa!.signIns[0]?.child.exit(0);
  await isa!.settle();
  assert(ran, 'in a home of its own');
  assert.equal(isa!.service.get('acc_default')?.home, ran);
});

test('third review 5: a failed Codex copy takes no sign-in from the default home that may be another person\'s', () => {
  const p = pc('retake', ['Isa', 'Stan Haas']);
  const isa = accountsOf(p, 1);
  const own = path.join(p.logins, 'codex', 'acc_codex');
  const login = (dir: string, who: string | undefined, day: number) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'auth.json'), JSON.stringify(codexLogin(who, 'r' + day, day)));
  };
  const refresh = () => JSON.parse(readFileSync(path.join(own, 'auth.json'), 'utf8')).tokens.refresh_token;
  isa.repo.save(row('acc_codex', { provider: 'codex', auth: 'cli', home: own, detected: true }));
  login(own, undefined, 1); // does not say whose it is
  login(path.join(p.dir, 'user', '.codex'), 'stan', 2);
  assert.equal(isa.service.markUnavailable('acc_codex', 'needs_login'), true);
  assert.equal(refresh(), 'r1');
  login(own, 'isa', 1);
  login(path.join(p.dir, 'user', '.codex'), 'isa', 2);
  isa.repo.save(row('acc_codex', { provider: 'codex', auth: 'cli', home: own, detected: true }));
  assert.equal(isa.service.markUnavailable('acc_codex', 'needs_login'), false, 'the same account\'s newer sign-in is taken as before');
  assert.equal(refresh(), 'r2');
});

test('fourth review 1: a sign-in from before the record is offered to no other company once its PC took it back; its files stay', async () => {
  const p = pc('withdrawn-old', ['Alex Lane', 'Alex Lane', 'Alex Lane']);
  const home = p.home('acc_sync');
  for (const n of [1, 3]) p.book(n, [home]); // synced here by 0.3.66: the first record cannot know that
  const [one, two, three] = [1, 2, 3].map((n) => accountsOf(p, n)) as [Accounts, Accounts, Accounts];
  assert.deepEqual(p.offered(2), ['acc_sync']);
  await one.service.remove('acc_sync', { synced: true });
  assert.deepEqual(p.offered(2), []);
  assert(!(await two.found()).includes('claude:acc_sync'));
  assert.deepEqual(droppedLoginFiles(p.company(1), p.logins, { id: 'acc_sync', provider: 'claude', auth: 'cli', home }, []), [], 'not proven to be a copy');
  assert(existsSync(path.join(home, '.credentials.json')));
  assert.equal(three.service.get('acc_sync')?.home, home, 'a company that uses it keeps it');
});

type Accounts = ReturnType<typeof accountsOf>;
/** What sync runs on in company `n`. */
const servicesOf = (p: ReturnType<typeof pc>, n: number, h: Accounts) => {
  const quiet = () => {};
  return { accounts: h.service, db: h.db, bus: h.bus, clock: { now: () => 1 }, paths: { accounts: p.logins }, host: { app: p.company(n) }, log: { debug: quiet, info: quiet, warn: quiet, error: quiet } } as never;
};
/** A sign-in of account `id` arrives in company `n` from a linked PC. */
const arrive = (p: ReturnType<typeof pc>, n: number, h: Accounts, id: string, provider: string, name: string, json: unknown, at = 1893456000000) =>
  loginsKind(servicesOf(p, n, h), { platform: 'win32', env: {}, homeDir: path.join(p.dir, 'user') })
    .write(id, { provider, at, files: [{ name, data: Buffer.from(JSON.stringify(json)).toString('base64') }] } as never, { from: { user: { role: 'ceo' }, device: { key: 'pc-b' } } } as never, true);
const claudeLogin = (token: string, expiresAt = 1893456000000) => ({ claudeAiOauth: { accessToken: 'a', refreshToken: token, expiresAt } });

for (const [label, left] of [['missing', undefined], ['emptied', '{}'], ['another', JSON.stringify(claudeLogin('old', 1793900000000))]] as const) {
  test(`fourth review 2: a sign-in from a linked PC goes into no home another person runs too (${label} login there)`, async () => {
    const p = pc('arrives-' + label, ['Isa', 'Stan Haas']);
    const both = p.home('acc_both');
    const file = path.join(both, '.credentials.json');
    if (left === undefined) rmSync(file); else writeFileSync(file, left);
    for (const n of [1, 2]) p.book(n, [both]);
    const [isa, stan] = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
    await arrive(p, 2, stan, 'acc_both', 'claude', '.credentials.json', claudeLogin('stans'));
    assert.equal(existsSync(file) ? readFileSync(file, 'utf8') : undefined, left, 'Isa\'s company runs in it');
    assert.equal(isa.service.get('acc_both')?.home, both);
    const { home } = stan.service.get('acc_both')!;
    assert.notEqual(home, both);
    assert.equal(JSON.parse(readFileSync(path.join(home!, '.credentials.json'), 'utf8')).claudeAiOauth.refreshToken, 'stans');
    assert.deepEqual(p.offered(1), []);
    await arrive(p, 2, stan, 'acc_both', 'claude', '.credentials.json', claudeLogin('newer', 1893456000001), 1893456000001);
    assert.equal(stan.service.get('acc_both')?.home, home, 'it stays in that one');
    assert.equal(JSON.parse(readFileSync(path.join(home!, '.credentials.json'), 'utf8')).claudeAiOauth.refreshToken, 'newer');
  });
}

test('fourth review 2: a newer file of the very login both persons run stays in their home; one person\'s home takes any', async () => {
  const p = pc('arrives-same', ['Isa', 'Stan Haas']);
  const both = path.join(p.logins, 'codex', 'acc_codex');
  mkdirSync(both, { recursive: true });
  const login = (token: string, day: number) => codexLogin('both', token, day);
  writeFileSync(path.join(both, 'auth.json'), JSON.stringify(login('r1', 1)));
  const all = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
  for (const h of all) h.repo.save(row('acc_codex', { provider: 'codex', auth: 'cli', home: both }));
  for (const n of [1, 2]) p.start(n);
  await arrive(p, 2, all[1], 'acc_codex', 'codex', 'auth.json', login('r2', 2));
  assert.equal(all[1].service.get('acc_codex')?.home, both);
  assert.equal(JSON.parse(readFileSync(path.join(both, 'auth.json'), 'utf8')).tokens.refresh_token, 'r2', 'or the other one would be signed out');

  const alone = pc('arrives-alone', ['Alex Lane', 'Alex Lane']);
  const home = alone.home('acc_own');
  rmSync(path.join(home, '.credentials.json'));
  for (const n of [1, 2]) alone.book(n, [home]);
  const [one] = [1, 2].map((n) => accountsOf(alone, n)) as [Accounts, Accounts];
  await arrive(alone, 1, one, 'acc_own', 'claude', '.credentials.json', claudeLogin('alex'));
  assert.equal(one.service.get('acc_own')?.home, home);
  assert(existsSync(path.join(home, '.credentials.json')));
});

/** An ACP CLI that answers its checks in this order, the last one from then on. */
const acpSays = (...states: Array<'ok' | 'needs_login' | 'error'>): HarnessOptions => ({
  clis: { copilot: '/bin/copilot' },
  realEngine: (id) => (id === 'acp' ? { id, checkAccount: async () => ({ state: states.length > 1 ? states.shift()! : states[0]! }), dispose: async () => {} } as never : undefined),
});

test('fourth review 4: a CLI with one sign-in per PC is added by hand only where that sign-in is not another person\'s', async () => {
  const p = pc('one-per-pc', ['Isa', 'Stan Haas']);
  const [isa, stan] = [1, 2].map((n) => accountsOf(p, n, acpSays('ok'))) as [Accounts, Accounts];
  await assert.rejects(stan.service.add({ provider: 'copilot' }), /another person/);
  assert.deepEqual(stan.repo.list(), [], 'and leaves no account behind');
  isa.repo.save(row('acc_hers', { provider: 'copilot', auth: 'cli' })); // from before: it keeps working
  assert.equal((await isa.service.add({ provider: 'copilot' })).id, 'acc_hers');
  p.start(1);
  await assert.rejects(stan.service.add({ provider: 'copilot' }), /another person/);
});

test('fourth review 4: where nobody is signed in to that CLI, its first person can be, in each company of theirs', async () => {
  const p = pc('one-per-pc-free', ['Isa', 'Stan Haas', 'Stan Haas']);
  const [isa, stan, other] = [1, 2, 3].map((n) => accountsOf(p, n, acpSays('needs_login', 'ok'))) as [Accounts, Accounts, Accounts];
  assert.equal((await stan.service.add({ provider: 'copilot' })).home, undefined);
  await assert.rejects(isa.service.add({ provider: 'copilot' }), /another person/, 'it is his from then on');
  await other.service.add({ provider: 'copilot' });
  assert.equal(other.repo.list().length, 1);
  for (const h of [isa, stan, other]) await h.settle();

  const alone = pc('one-per-pc-alone', ['Alex Lane', 'Alex Lane']);
  for (const n of [1, 2]) {
    const h = accountsOf(alone, n, acpSays('ok'));
    assert.equal((await h.service.add({ provider: 'copilot' })).state, 'ok');
    await h.settle();
  }
});

test('fourth review 4: a plan that arrives from a linked PC never runs on a CLI sign-in that may be another person\'s', () => {
  const take = (p: ReturnType<typeof pc>, n: number, h: Accounts, id: string, provider: string, existed = false) =>
    TABLE.get('accounts')!.write!({ id, provider, label: id, auth: 'cli', state: 'unknown', home: null, priority: 0, enabled: 1, detected: 0, created_at: 1 } as never, { s: servicesOf(p, n, h), first: false } as never, existed);
  const p = pc('arrives-default', ['Isa', 'Stan Haas']);
  const [isa, stan] = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
  take(p, 2, stan, 'acc_gemini', 'gemini-cli');
  take(p, 2, stan, 'acc_copilot', 'copilot');
  assert.equal(stan.repo.get('acc_gemini')?.home, path.join(p.logins, 'gemini-cli', 'acc_gemini'), 'this CLI has homes of its own');
  assert.equal(stan.repo.get('acc_copilot'), undefined, 'this one has none');
  isa.repo.save(row('acc_hers', { provider: 'copilot', auth: 'cli' }));
  take(p, 1, isa, 'acc_hers', 'copilot', true);
  assert.equal(isa.repo.get('acc_hers')?.home, undefined);
  assert.equal(isa.repo.list().length, 1, 'one that is here stays as it is');

  const alone = pc('arrives-default-alone', ['Alex Lane', 'Alex Lane']);
  const one = accountsOf(alone, 1);
  for (const provider of ['gemini-cli', 'copilot']) {
    take(alone, 1, one, 'acc_' + provider, provider);
    const here = one.repo.get('acc_' + provider);
    assert.deepEqual([here?.id, here?.home], ['acc_' + provider, undefined]);
  }
});

/** A made-up Codex login of workspace `acct_team`; its id token names `who`, or nobody. */
const codexLogin = (who: string | undefined, token: string, day: number) => {
  const part = (json: unknown) => Buffer.from(JSON.stringify(json)).toString('base64url');
  const id_token = who && [part({ alg: 'none' }), part({ sub: 'user-' + who, email: who + '@example.com' }), 'made-up'].join('.');
  return { tokens: { refresh_token: token, account_id: 'acct_team', ...(id_token ? { id_token } : {}) }, last_refresh: `2026-11-1${day}T00:00:00Z` };
};
/** A Codex home every company here runs in (company 1 as a copy of the CLI's default login), and that default login. */
function codexHome(p: ReturnType<typeof pc>, all: Accounts[]) {
  const [home, standard] = [path.join(p.logins, 'codex', 'acc_codex'), path.join(p.dir, 'user', '.codex')];
  const file = path.join(home, 'auth.json');
  for (const dir of [home, standard]) mkdirSync(dir, { recursive: true });
  for (const [i, h] of all.entries()) h.repo.save(row('acc_codex', { provider: 'codex', auth: 'cli', home, detected: i === 0 }));
  for (const i of all.keys()) p.start(i + 1);
  const put = (dir: string, login: unknown) => (login === undefined ? rmSync(path.join(dir, 'auth.json'), { force: true }) : writeFileSync(path.join(dir, 'auth.json'), JSON.stringify(login)));
  const token = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).tokens?.refresh_token : undefined) as string | undefined;
  return { home, here: (login: unknown) => put(home, login), standard: (login: unknown) => put(standard, login), token };
}
/** The PC's record of who ran which home is gone: every owner is unknown. */
const loseRecord = (p: ReturnType<typeof pc>) => rmSync(path.join(p.dir, '.profiles', 'owners.db'));

for (const [label, left, token] of [['missing', undefined, undefined], ['emptied', {}, undefined], ['unnamed', codexLogin(undefined, 'r1', 1), 'r1'], ['another', codexLogin('stan', 'r1', 1), 'r1']] as const) {
  test(`fifth review 1: a failed Codex copy brings no sign-in into a home another person runs too (${label} login there)`, async () => {
    const p = pc('retake-into-' + label, ['Isa', 'Stan Haas']);
    const [isa, stan] = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
    assert(claimDefault(p.company(1), 'codex', true), 'the default home is proven hers');
    const codex = codexHome(p, [isa, stan]);
    codex.here(left);
    codex.standard(codexLogin('isa', 'r2', 2));
    assert.equal(isa.service.markUnavailable('acc_codex', 'needs_login'), true);
    assert.equal(codex.token(), token, 'Stan\'s company runs in it');
    assert.equal(stan.service.get('acc_codex')?.home, codex.home);
    await isa.service.login('acc_codex');
    assert.notEqual(isa.signIns[0]?.options.env?.CODEX_HOME, codex.home, 'she signs in again in a home of her own');
    isa.signIns[0]?.child.exit(0);
    await isa.settle();
  });
}

test('fifth review 1: the same user\'s newer sign-in still refreshes a shared Codex copy, whoever is recorded', () => {
  for (const lost of [false, true]) {
    const p = pc('retake-same-' + lost, ['Isa', 'Stan Haas']);
    const all = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
    const codex = codexHome(p, all);
    if (lost) loseRecord(p);
    codex.here(codexLogin('isa', 'r1', 1));
    codex.standard(codexLogin('isa', 'r2', 2));
    assert.equal(all[0].service.markUnavailable('acc_codex', 'needs_login'), false);
    assert.equal(codex.token(), 'r2');
  }
});

test('fifth review 1: one person\'s Codex copy is taken again as before, also one that is gone; with the record lost it is not', () => {
  for (const [label, left] of [['gone', undefined], ['unnamed', codexLogin(undefined, 'r1', 1)]] as const) for (const lost of [false, true]) {
    const p = pc(`retake-alone-${label}-${lost}`, ['Alex Lane', 'Alex Lane']);
    const all = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
    const codex = codexHome(p, all);
    if (lost) loseRecord(p);
    codex.here(left);
    codex.standard(codexLogin(undefined, 'r2', 2));
    assert.equal(all[0].service.markUnavailable('acc_codex', 'needs_login'), lost);
    assert.equal(codex.token(), lost ? left && 'r1' : 'r2', lost ? 'whose either home is cannot be told' : label);
  }
});

/** Copilot CLI and Antigravity, each saying what its check finds; `started`: the ACP sign-ins that began. */
const onePerPc = (state: 'ok' | 'needs_login') => {
  const started: string[] = [];
  const engine = {
    id: 'acp', checkAccount: async () => ({ state }), dispose: async () => {},
    authMethods: async () => [{ id: 'oauth-personal', name: 'Sign in with Google' }],
    authenticate: async (account: { id: string }) => { started.push(account.id); return true; },
  };
  const options: HarnessOptions = { clis: { copilot: '/bin/copilot', agy: '/bin/agy' }, realEngine: (id) => (id === 'acp' ? engine as never : undefined) };
  return { started, options };
};

for (const provider of ['copilot', 'antigravity'] as const) {
  test(`fifth review 2: an account from before starts no sign-in where the PC's only one is or may be another person's (${provider})`, async () => {
    const p = pc('one-sign-in-' + provider, ['Isa', 'Stan Haas']);
    const acp = onePerPc('needs_login');
    const all = [1, 2].map((n) => accountsOf(p, n, acp.options)) as [Accounts, Accounts];
    for (const h of all) h.repo.save(row('acc_old', { provider, auth: 'cli', state: 'needs_login' }));
    for (const n of [1, 2]) p.start(n);
    const before = all.map((h) => h.calls.length);
    for (const h of all) {
      await assert.rejects(h.service.login('acc_old'), /was not signed in: .*another person/);
      await assert.rejects(h.service.add({ provider }), /another person/);
      assert.equal(h.repo.list().length, 1, 'the account stays');
    }
    assert.deepEqual([all.map((h) => h.calls.length), acp.started], [before, []], 'no sign-in began');
  });

  test(`fifth review 2: with the record lost an account from before starts no sign-in; a new one does where nobody is signed in (${provider})`, async () => {
    for (const state of ['ok', 'needs_login'] as const) for (const before of [true, false]) {
      const p = pc(`one-unknown-${provider}-${state}-${before}`, ['Isa', 'Stan Haas']);
      const acp = onePerPc(state);
      const [isa] = [1, 2].map((n) => accountsOf(p, n, acp.options)) as [Accounts, Accounts];
      if (before) isa.repo.save(row('acc_old', { provider, auth: 'cli', state: 'needs_login' }));
      for (const n of [1, 2]) p.start(n);
      loseRecord(p);
      if (before) await assert.rejects(isa.service.login('acc_old'), /another person/, 'an unknown person may have run it too');
      else if (state === 'ok') await assert.rejects(isa.service.add({ provider }), /was not added: .*another person/);
      else assert.equal((await isa.service.add({ provider })).provider, provider);
      await isa.settle();
    }
  });

  test(`fifth review 2: one person signs in to it in each of their companies as before (${provider})`, async () => {
    const p = pc('one-person-' + provider, ['Alex Lane', 'Alex Lane']);
    const acp = onePerPc('ok');
    const all = [1, 2].map((n) => accountsOf(p, n, acp.options)) as [Accounts, Accounts];
    for (const h of all) {
      h.repo.save(row('acc_old', { provider, auth: 'cli', state: 'needs_login' }));
      assert.equal((await h.service.login('acc_old')).started, true);
      await h.settle();
    }
  });
}

test('fifth review 3: two users of one Codex workspace are two sign-ins – a linked PC never writes one over the other', async () => {
  for (const lost of [false, true]) {
    const p = pc('workspace-' + lost, ['Isa', 'Stan Haas']);
    const all = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
    const codex = codexHome(p, all);
    if (lost) loseRecord(p);
    codex.here(codexLogin('isa', 'r1', 1));
    await arrive(p, 2, all[1], 'acc_codex', 'codex', 'auth.json', codexLogin('stan', 's1', 2));
    assert.equal(codex.token(), 'r1', 'Isa\'s company runs on it');
    await arrive(p, 1, all[0], 'acc_codex', 'codex', 'auth.json', codexLogin('isa', 'r2', 3), 1893456000001);
    assert.equal(codex.token(), 'r2', 'her own refreshed token still arrives');
    assert.equal(all[0].service.get('acc_codex')?.home, codex.home);
  }
});

for (const [label, here, comes] of [['here', undefined, 'stan'], ['arriving', 'isa', undefined]] as const) {
  test(`fifth review 3: a Codex login that does not say whose it is (the one ${label}) is not mixed with another person's`, async () => {
    const p = pc('unnamed-' + label, ['Isa', 'Stan Haas']);
    const all = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
    const codex = codexHome(p, all);
    codex.here(codexLogin(here, 'r1', 1));
    await arrive(p, 2, all[1], 'acc_codex', 'codex', 'auth.json', codexLogin(comes, 's1', 2));
    assert.equal(codex.token(), 'r1');
    assert.equal(all[0].service.get('acc_codex')?.home, codex.home);
    const { home } = all[1].service.get('acc_codex')!;
    assert.notEqual(home, codex.home, 'it arrives in a home of its own');
    assert.equal(JSON.parse(readFileSync(path.join(home!, 'auth.json'), 'utf8')).tokens.refresh_token, 's1');

    const alone = pc('unnamed-alone-' + label, ['Alex Lane', 'Alex Lane']);
    const own = [1, 2].map((n) => accountsOf(alone, n)) as [Accounts, Accounts];
    const one = codexHome(alone, own);
    one.here(codexLogin(here, 'r1', 1));
    await arrive(alone, 2, own[1], 'acc_codex', 'codex', 'auth.json', codexLogin(comes, 's1', 2));
    assert.deepEqual([one.token(), own[1].service.get('acc_codex')?.home], ['s1', one.home], 'one person\'s companies go on as before');
  });
}

test('a newer login of another user here is neither overwritten nor sent back', async () => {
  const p = pc('newer-other', ['Isa', 'Stan Haas']);
  const all = [1, 2].map((n) => accountsOf(p, n)) as [Accounts, Accounts];
  const codex = codexHome(p, all);
  const comes = (who: string, at: number) => arrive(p, 2, all[1], 'acc_codex', 'codex', 'auth.json', codexLogin(who, 'old', 1), at);
  codex.here(codexLogin('isa', 'r9', 9));
  assert.equal(await comes('stan', 1), undefined, 'Isa\'s does not travel to Stan\'s PC');
  assert.equal(await comes('isa', 1), 'kept', 'an older one of the same user still gets the newer one back');
  assert.equal(codex.token(), 'r9');
});

test('a signed-out CLI with one sign-in per PC is free only while no unrecorded company here may run it', async () => {
  const p = pc('unread-company', ['Isa', 'Stan Haas']);
  const file = path.join(p.company(2).dataDir, 'workforce.db');
  const whole = readFileSync(file);
  writeFileSync(file, 'not a database, as long as a header needs to be '.repeat(40));
  const isa = accountsOf(p, 1, onePerPc('needs_login').options);
  await assert.rejects(isa.service.add({ provider: 'copilot' }), /another person/, 'his company cannot be read');

  writeFileSync(file, whole);
  const keep = (change: (repo: AccountRepo) => void) => { const db = new Db(file); change(new AccountRepo(db)); db.close(); };
  keep((repo) => repo.save(row('acc_his', { provider: 'copilot', auth: 'cli' })));
  await assert.rejects(isa.service.add({ provider: 'copilot' }), /another person/, 'his account runs on it, though his company has not started since');

  keep((repo) => repo.remove('acc_his'));
  assert.equal((await isa.service.add({ provider: 'copilot' })).provider, 'copilot', 'nobody else runs it');
  await isa.settle();
});

test('a found sign-in is not added while the record cannot be written: a sentence says what to do, "Not here" stays, a later click works', { skip: process.platform === 'darwin' }, async (t) => {
  const p = pc('unwritten', ['Alex Lane', 'Alex Lane']);
  p.book(2, [p.home('acc_other')]);
  for (const n of [1, 2]) p.start(n);
  const homeDir = path.join(p.dir, 'user');
  mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
  writeFileSync(path.join(homeDir, '.claude', '.credentials.json'), '{"claudeAiOauth":{"accessToken":"b","refreshToken":"s","expiresAt":1793900000000}}');
  writeFileSync(path.join(homeDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: 'default@example.com' } }));
  const warned: string[] = [];
  const quiet = () => {};
  const h = harness({ app: p.company(1), accounts: p.logins, homeDir, log: { debug: quiet, info: quiet, error: quiet, warn: (message, data) => { warned.push(`${message}: ${String(data?.error)}`); } } });
  h.login.claude = true;
  h.login.codex = false;
  const keys = ['claude:acc_other', 'claude:default'];
  const marks = () => new DismissedLogins(h.db, () => 0).list();
  assert.deepEqual((await h.service.detect()).found?.map(({ key }) => key).sort(), keys);
  for (const key of keys) await h.service.declineFound(key);
  const declined = marks();
  assert.equal(declined.length, 4, 'each by its home and by its address');

  const { exec } = DatabaseSync.prototype;
  const hold = new DatabaseSync(path.join(p.dir, '.profiles', 'owners.db'));
  try {
    hold.exec('BEGIN IMMEDIATE');
    const waits = t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
      if (sql === 'BEGIN IMMEDIATE') exec.call(this, 'PRAGMA busy_timeout = 0'); // the five seconds are over at once
      exec.call(this, sql);
    });
    const said = { code: 'unavailable', message: /^The Claude Code sign-in was not added, .* Try again in a moment\./ };
    for (const key of keys) await assert.rejects(h.service.useFound(key), said, key);
    await assert.rejects(h.service.add({ provider: 'claude', detected: true }), said, 'Add again');
    waits.mock.restore();
    hold.exec('ROLLBACK');
  } finally { hold.close(); }
  assert.deepEqual(h.repo.list(), []);
  assert.deepEqual(marks(), declined, 'nothing was added, so their "Not here" still stands');
  assert.equal(warned.filter((line) => /^found sign-in not recorded: .*locked/.test(line)).length, 3, 'the log names the reason');

  assert.equal((await h.service.useFound('claude:acc_other')).id, 'acc_other');
  assert.equal((await h.service.add({ provider: 'claude', detected: true })).home, undefined, 'the CLI\'s own home');
  assert.deepEqual(marks(), []);
  await h.settle();
});
