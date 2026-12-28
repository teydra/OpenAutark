// Main and a sibling runtime must agree before any window is ready. Fake folders and process liveness only.
// Owns: plain, automatic and replacement starts. Never: starts an app or moves anything to the bin.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { launchFlags } from '../../../src/main/app-paths.ts';
import { markSetUp } from '../../../src/runtime/devices/connect.ts';
import { bind, startPerson } from '../../../src/runtime/root/person.ts';
import { companyArgs, launchCompany, remainingCompanies, startingCompany } from '../../../src/main/companies.ts';
import { removeCompany, type RemoveDeps } from '../../../src/main/company-remove.ts';
import { CREATING_FILE } from '../../../src/host/company-folder.ts';
import { readHome, writeHome } from '../../../src/host/user-home.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { homePc } from '../host/home-fixture.ts';

type Pc = ReturnType<typeof homePc>;
function remove(p: Pc, id: string | null) {
  const calls: string[][] = [];
  const deps: RemoveDeps = {
    companies: p.companies, current: id, now: () => 1, visible: () => true,
    spawn: (args) => { calls.push(args); }, quit() {}, call: async () => false, sweep() {},
    setTimer: (fn) => { fn(); },
  };
  return { calls, run: () => removeCompany({ id }, deps) };
}
const running = (dir: string) => writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ pid: process.pid, port: 1, token: 'fixture' }));

test('an ordinary first company or unmarked unfinished folder always wins; otherwise ready before home before loading', (t) => {
  const p = homePc(t);
  const start = () => startingCompany(null, p.companies);
  p.add(1);
  p.loading(2);
  assert.equal(start(), null);
  p.home(1);
  assert.equal(start(), null);
  p.add(10);
  p.add(3, randomUUID()); // different old profile ids are one user
  assert.equal(start(), 'company-3');
  assert.deepEqual(remainingCompanies(p.companies), ['company-2', 'company-3', 'company-10']);
  assert.equal(startingCompany('company-2', p.companies), 'company-2');
  p.loading(1);
  assert.equal(start(), 'company-3');
});

test('a home without companies stays; neither sign-in, launcher nor rest starts or redirects a home', (t) => {
  const p = homePc(t);
  p.home(1);
  assert.equal(startingCompany(null, p.companies), null);
  p.add(2, p.registered());
  assert.equal(startingCompany(null, p.companies), null);
  p.home(3);
  p.add(4);
  for (const rest of [true, false]) {
    assert.equal(startingCompany(null, p.companies, rest, !rest), undefined);
    assert.equal(startingCompany('company-3', p.companies, rest, !rest), undefined);
    assert.equal(startingCompany('company-2', p.companies, rest, !rest), 'company-2');
  }
  assert.equal(startingCompany('company-3', p.companies), 'company-3');
});

test('removed first: new-folder sentinel, loading alone, own home, then lowest ready; never another user', (t) => {
  const p = homePc(t);
  const start = () => startingCompany(null, p.companies);
  const user = p.registered();
  p.add(1, user);
  writeFileSync(path.join(p.first, REMOVED_FILE), '{}');
  assert.equal(start(), null);
  p.add(2);
  p.add(3, p.registered());
  assert.equal(start(), null);
  p.loading(4, user);
  assert.equal(start(), 'company-4');
  p.home(5, user);
  assert.equal(start(), 'company-5');
  p.add(7, user);
  p.add(6, user);
  assert.equal(start(), 'company-6');
  assert.equal(startingCompany(null, p.companies, false, true), undefined);
  writeFileSync(path.join(p.folder(6), LOCAL_PROFILE_FILE), '{');
  assert.equal(start(), 'company-7');
});

test('an older first folder in the bin: plain launches reuse their own new home even after setup', (t) => {
  const p = homePc(t);
  const marker = path.join(p.first, REMOVED_FILE);
  writeFileSync(marker, JSON.stringify({ at: 1 }));
  const other = p.registered();
  p.add(2, other);
  const launch = (...args: string[]) => launchCompany(null, p.companies, launchFlags(args));
  for (const flag of ['--sign-in', '--launcher', '--rest-only']) assert.equal(launch(flag), undefined);
  assert.equal(launch(), 'company-3');
  assert.ok(startPerson(p.app(3)).id !== other);
  p.boot(3).close();
  assert.ok(readHome(p.folder(3)));
  assert.equal(launch(), 'company-3');
  const { s, close } = p.boot(3);
  markSetUp(s);
  close();
  assert.ok(!readHome(p.folder(3)));
  assert.equal(launch(), 'company-3');
  assert.deepEqual(remainingCompanies(p.companies), ['company-2', 'company-3']);
  assert.ok(existsSync(marker) && !existsSync(path.join(p.first, LOCAL_PROFILE_FILE)));
  assert.equal(launch('--sign-in'), undefined);
  p.add(3, other); // a new binding is not our destination
  assert.equal(launch(), 'company-4');
  assert.equal(launch(), 'company-4'); // before the runtime first starts, too
});

test('a later registration does not lose a plain start made after the first company went', (t) => {
  const p = homePc(t);
  const marker = path.join(p.first, REMOVED_FILE);
  writeFileSync(marker, JSON.stringify({ at: 1 }));
  const launch = () => launchCompany(null, p.companies, launchFlags([]));
  assert.equal(launch(), 'company-2');
  startPerson(p.app(2));
  p.boot(2).close();
  p.add(3, p.registered());
  assert.equal(launch(), 'company-2');
  writeFileSync(path.join(p.folder(2), REMOVED_FILE), '{}');
  assert.equal(launch(), 'company-4');
  rmSync(marker); // undo
  assert.equal(launch(), null);
  writeFileSync(marker, JSON.stringify({ at: 2 }));
  assert.equal(launch(), 'company-5'); // another removal is a different start
});

test('an earlier start does not select the same person in the same folder with a different store', (t) => {
  const p = homePc(t);
  writeFileSync(path.join(p.first, REMOVED_FILE), '{"at":1}');
  p.add(2, p.registered());
  const launch = () => launchCompany(null, p.companies, launchFlags([]));
  assert.equal(launch(), 'company-3');
  const { id } = startPerson(p.app(3));
  assert.equal(launch(), 'company-3');
  bind(p.folder(3), { id, storeId: randomUUID() });
  assert.equal(launch(), 'company-4');
  assert.equal(launch(), 'company-4');
});

test('an earlier start does not select a reused folder number, even with the same profile', (t) => {
  const p = homePc(t);
  writeFileSync(path.join(p.first, REMOVED_FILE), '{"at":1}');
  p.add(2, p.registered());
  const launch = () => launchCompany(null, p.companies, launchFlags([]));
  assert.equal(launch(), 'company-3');
  const person = startPerson(p.app(3));
  renameSync(p.folder(3), path.join(p.root, 'was'));
  p.add(3, person.id);
  assert.equal(launch(), 'company-4');
  rmSync(path.join(p.folder(4), LOCAL_PROFILE_FILE));
  assert.equal(launch(), 'company-5');
  assert.equal(launch(), 'company-5');
});

test('off: a plain start after the bin keeps the old first choice and creation mark', (t) => {
  const p = homePc(t);
  userHomes.on = false;
  writeFileSync(path.join(p.first, REMOVED_FILE), '{"at":1}');
  const launch = () => launchCompany(null, p.companies, launchFlags([]));
  assert.equal(launch(), 'company-2');
  assert.ok(existsSync(path.join(p.folder(2), CREATING_FILE)));
  assert.ok(!existsSync(path.join(p.folder(2), LOCAL_PROFILE_FILE)));
  assert.equal(launch(), 'company-2');
  p.add(2, p.registered());
  assert.equal(launch(), 'company-2');
});

test('remove: running own company beats ready, home and running load; after the bin the same user still owns the start', async (t) => {
  const p = homePc(t);
  const user = p.registered();
  p.add(1, user);
  running(p.add(2, p.registered()));
  p.loading(3, user);
  running(p.folder(3));
  p.home(4, user);
  p.add(5, user);
  running(p.add(6, user));
  const first = remove(p, null);
  await first.run();
  assert.deepEqual(first.calls, [companyArgs('company-6')]);
  rmSync(path.join(p.first, LOCAL_PROFILE_FILE)); // the first folder's data has gone to the bin
  assert.equal(startingCompany(null, p.companies), 'company-5');
  await remove(p, 'company-6').run();
  const last = remove(p, 'company-5');
  await last.run();
  assert.deepEqual(last.calls, [companyArgs('company-4')]);
  await assert.rejects(remove(p, 'company-4').run(), /not a company yet/);
  assert.equal(existsSync(path.join(p.folder(4), REMOVED_FILE)), false);
});

test('a numbered home being created stays out of automatic selection', async (t) => {
  const p = homePc(t);
  const start = () => startingCompany(null, p.companies);
  p.home(1);
  const next = p.folder(2);
  mkdirSync(next);
  writeHome(next, { user: p.registered() });
  assert.equal(start(), null);
  assert.equal(startingCompany('company-2', p.companies, false, true), undefined);
  assert.deepEqual(remainingCompanies(p.companies), ['company-2']); // never delete or hide it on this evidence
  p.add(3);
  assert.equal(start(), 'company-3');
  mkdirSync(path.join(next, 'logs'));
  writeFileSync(path.join(next, CREATING_FILE), '{}');
  writeFileSync(path.join(next, LOCAL_PROFILE_FILE + '.1.tmp'), '{}');
  assert.equal(start(), 'company-3');
  const current = remove(p, 'company-3');
  await current.run();
  assert.deepEqual(current.calls, [companyArgs(null)]);
  writeFileSync(path.join(p.first, REMOVED_FILE), '{}');
  p.loading(4);
  assert.equal(start(), 'company-4');
  p.add(5);
  assert.equal(start(), 'company-5');
  userHomes.on = false;
  assert.equal(start(), 'company-2'); // unchanged old ordering
  userHomes.on = true;
  writeFileSync(path.join(next, 'settings.json'), '{}');
  assert.equal(start(), 'company-5'); // its owner is unclear on this shared PC
  assert.ok(remainingCompanies(p.companies).includes('company-2'));
});

test('a company without a binding is still eligible on a PC from before local registrations', (t) => {
  const p = homePc(t);
  p.home(1);
  mkdirSync(p.folder(2));
  writeFileSync(path.join(p.folder(2), 'settings.json'), '{}');
  assert.equal(startingCompany(null, p.companies), 'company-2');
});

test('a registered company known only by its folder record cannot replace another user’s home or company', async (t) => {
  const p = homePc(t);
  p.home(1);
  running(p.recorded(2));
  assert.equal(startingCompany(null, p.companies), null);
  assert.deepEqual(remainingCompanies(p.companies), ['company-2']);
  p.add(3);
  assert.equal(startingCompany(null, p.companies), 'company-3');
  const current = remove(p, 'company-3');
  await current.run();
  assert.deepEqual(current.calls, [companyArgs(null)]);
});

test('a stopped home writer does not prevent the first desktop from becoming a home', (t) => {
  const p = homePc(t);
  p.add(1);
  mkdirSync(p.folder(2));
  writeFileSync(path.join(p.folder(2), 'user-home.json.1.tmp'), '{}');
  p.boot(1);
  assert.ok(readHome(p.first));
  assert.equal(startingCompany(null, p.companies), null);
  p.loading(2);
  assert.equal(startingCompany('company-2', p.companies, false, true), 'company-2');
});

test('off: same entries, same first folder and same automatic wake, even with marks on disk', (t) => {
  const p = homePc(t);
  p.home(1);
  p.home(2);
  p.add(3, p.registered());
  userHomes.on = false;
  assert.deepEqual(remainingCompanies(p.companies), [null, 'company-2', 'company-3']);
  assert.deepEqual(listCompanies(p.app(3)).map(({ id, home }) => [id, home]), [[null, undefined], ['company-2', undefined], ['company-3', undefined]]);
  assert.equal(startingCompany(null, p.companies), null);
  assert.equal(startingCompany('company-2', p.companies, true), 'company-2');
  p.boot(1, { step: 'done' });
  assert.ok(readHome(p.first));
});
