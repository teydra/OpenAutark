// The evidence for a home is deliberately stronger than "there is a file". A second process must see the
// committed company immediately, even when the process doing the join has not finished its first run.
// Owns: lifetime and ownership assertions on private test folders. Never: starts the desktop or a service.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { homeIn } from '../../../src/host/home-folder.ts';
import { readHome, removeHome, writeHome } from '../../../src/host/user-home.ts';
import { remainingCompanies, startingCompany } from '../../../src/main/companies.ts';
import { ownsDefault } from '../../../src/runtime/accounts/home-access.ts';
import { markSetUp } from '../../../src/runtime/devices/connect.ts';
import { leaveHome } from '../../../src/runtime/onboarding/user-home.ts';
import { heldBy } from '../../../src/runtime/remote/already-here.ts';
import { keysHere } from '../../../src/runtime/remote/company-keys.ts';
import { allFolders, listCompanies } from '../../../src/runtime/root/companies.ts';
import { listLocalUsers, openLocalUser } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, LEGACY, profileFile, startPerson } from '../../../src/runtime/root/person.ts';
import { register } from '../../../src/runtime/rpc/handlers/companies.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { homePc } from './home-fixture.ts';

test('a crash before the binding: the mark never assigns a person; startPerson and LEGACY are both understood', (t) => {
  const p = homePc(t);
  const old = p.registered();
  writeHome(p.first, { user: old, begin: 'connect' });
  assert.equal(!!homeIn(p.first), false);
  assert.deepEqual(remainingCompanies(p.companies), [null]);
  const person = startPerson(p.app(1));
  assert.ok(person.id !== old && person.id !== LEGACY);
  p.boot(1).close();
  assert.ok(homeIn(p.first)?.user === person.id);
  assert.equal(homeIn(p.first)?.begin, undefined);
  p.add(1, LEGACY);
  assert.deepEqual(remainingCompanies(p.companies), [null]);
  p.boot(1).close();
  assert.ok(homeIn(p.first)?.user === LEGACY);
  removeHome(p.first);
  p.boot(1);
  assert.ok(homeIn(p.first));
});

test('start: no phone, explicit start, reserved binding, or unfinished folder beside a real company of this user', (t) => {
  const p = homePc(t);
  p.add(1);
  p.boot(1, { noScreen: true }).close();
  assert.ok(!readHome(p.first));
  p.boot(1, { start: 'new' }).close();
  assert.ok(!readHome(p.first));
  bind(p.first, { id: LEGACY, storeId: LEGACY, start: 'join' });
  p.boot(1).close();
  assert.ok(!readHome(p.first));
  bind(p.first, { id: LEGACY, storeId: LEGACY, company: 'Test' });
  p.boot(1).close();
  assert.ok(!readHome(p.first));
  p.add(1);
  p.add(2, randomUUID());
  p.boot(1).close();
  assert.ok(!readHome(p.first));
  p.add(2, p.registered());
  p.boot(1).close();
  assert.ok(homeIn(p.first));
  p.add(3);
  p.boot(1).close();
  assert.ok(homeIn(p.first), 'keep a home when another company arrives');
  removeHome(p.first);
  p.boot(1).close();
  assert.ok(!readHome(p.first), 'a crash before setup with another company leaves an unfinished company');
});

test('only the home itself lists it; ownership and the user picker still find its person', (t) => {
  const p = homePc(t);
  const user = p.registered();
  p.home(1, user);
  p.add(2);
  assert.ok(listCompanies(p.app(1)).some((entry) => entry.current && entry.home));
  assert.deepEqual(listCompanies(p.app(2)).map((entry) => entry.id), ['company-2']);
  assert.ok(allFolders(p.app(2)).some((entry) => entry.home));
  assert.equal(heldBy(p.app(1)), undefined);
  assert.equal(keysHere(p.app(1), undefined, () => undefined).length, 1);
  writeFileSync(profileFile(p.dir, user), JSON.stringify({ id: user, name: 'Amy' }));
  assert.ok(listLocalUsers(p.app(2)).some((item) => item.id === user));
  assert.ok(openLocalUser(p.app(2), user).companies.some((entry) => entry.home));
  rmSync(bindingFile(p.first));
  assert.deepEqual(remainingCompanies(p.companies), [null, 'company-2']);
});

test('remove, leave and export refuse even an explicit request for this home', async (t) => {
  const p = homePc(t);
  p.home(1);
  const table = new HandlerTable();
  register(table);
  const host = { app: p.app(1), removeCompany: () => assert.fail('must not remove') };
  const ctx = { scope: { kind: 'owner', person: true, desktop: true }, services: { host } } as unknown as HandlerContext;
  for (const method of ['companies.remove', 'companies.leave', 'companies.export'] as const) {
    const params = method === 'companies.export' ? { id: null, dir: p.root } : { id: null };
    await assert.rejects(async () => table.get(method)!.handler(params as never, ctx), /not a company yet/);
  }
  assert.ok(homeIn(p.first));
});

test('a nameless home does not take the PC sign-in away from Ben; a named person or unreadable card still counts', (t) => {
  const p = homePc(t);
  // Establish Ben's ownership before the other folder exists. Finding two already-bound folders
  // with no owner record is a lost record, not proof that Ben may use the PC's sign-in.
  mkdirSync(p.folder(2));
  writeFileSync(path.join(p.folder(2), 'settings.json'), JSON.stringify({ profile: { name: 'Ben' } }));
  startPerson(p.app(2));
  assert.ok(ownsDefault(p.app(2), 'claude'));
  const other = randomUUID();
  p.home(1, other);
  assert.ok(ownsDefault(p.app(2), 'claude'));
  const card = profileFile(p.dir, other);
  writeFileSync(card, JSON.stringify({ id: other, name: 'Amy' }));
  assert.ok(!ownsDefault(p.app(2), 'claude'));
  writeFileSync(card, '{');
  assert.ok(!ownsDefault(p.app(2), 'claude'));
});

test('setup never makes or leaves a home, even when only the settings file says done', (t) => {
  const p = homePc(t);
  p.add(1);
  p.boot(1, { step: 'done' }).close();
  assert.ok(!readHome(p.first));
  const { s, close } = p.boot(1);
  assert.ok(homeIn(p.first));
  markSetUp(s);
  assert.ok(!readHome(p.first));
  close();
  writeHome(p.first, { user: LEGACY });
  p.boot(1).close();
  assert.ok(!readHome(p.first));
  p.home(2);
  writeFileSync(path.join(p.folder(2), 'settings.json'), '{/* older */ "onboarding":{"step":"done"}}');
  assert.ok(!homeIn(p.folder(2)));
});

/** Ask both readers in a fresh Node process while the writer still has its connection open. No ids leave it. */
function otherProcess(first: string, expected: boolean): void {
  const script = `
    import path from 'node:path';
    import { userHomes } from '${new URL('../../../src/shared/model/my-id.ts', import.meta.url).href}';
    import { listCompanies } from '${new URL('../../../src/runtime/root/companies.ts', import.meta.url).href}';
    import { remainingCompanies, startingCompany } from '${new URL('../../../src/main/companies.ts', import.meta.url).href}';
    userHomes.on = true;
    const first = process.argv[1];
    const companies = { first, dir: first + ' Companies' };
    const app = { companies, dataDir: path.join(companies.dir, 'company-2') };
    const expected = process.argv[2] === 'yes';
    if (listCompanies(app).some(entry => entry.id === null) !== expected) process.exitCode = 2;
    if (remainingCompanies(companies).includes(null) !== expected) process.exitCode = 3;
    if ((startingCompany(null, companies) === null) !== expected) process.exitCode = 4;
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script, first, expected ? 'yes' : 'no'],
    { timeout: 30_000, windowsHide: true, stdio: 'ignore' });
  assert.equal(result.status, 0, 'another process: 2 list, 3 main list, 4 start');
}

test('between the join commit and finishFirstRun, main and another process list the company even with a stale mark', (t) => {
  const p = homePc(t);
  p.home(1, LEGACY, 'connect');
  const { db, close } = p.boot(1);
  p.add(2);
  otherProcess(p.first, false);
  const kv = new KvRepo(db);
  assert.throws(() => leaveHome(db, () => db.tx(() => {
    assert.ok(!readHome(p.first));
    kv.set('company', 'key', {}, 1);
    throw new Error('test rollback');
  })), /test rollback/);
  assert.equal(homeIn(p.first)?.begin, 'connect');
  leaveHome(db, () => db.tx(() => {
    kv.set('company', 'key', {}, 2);
    kv.set('company', 'joining', {}, 2);
  }));
  assert.ok(!readHome(p.first));
  writeHome(p.first, { user: LEGACY }); // a stale mark from before the join
  otherProcess(p.first, true);
  assert.equal(startingCompany(null, p.companies), null);
  close();
  p.boot(1).close();
  assert.ok(!readHome(p.first));
});

test('setUp alone and a stored key alone each veto an accidental mark outside the runtime', (t) => {
  const p = homePc(t);
  p.home(1);
  const { db } = p.boot(1);
  p.add(2);
  const kv = new KvRepo(db);
  kv.set('company.state', 'setUp', true, 1);
  otherProcess(p.first, true);
  db.run("DELETE FROM kv WHERE ns = 'company.state' AND key = 'setUp'", []);
  kv.set('company', 'key', {}, 2);
  otherProcess(p.first, true);
});
