// Whose a new company is where a PC has several users (root/profiles.ts ownUser, newForOwnUser, createForProfile): the user of
// the company it is made in, bound before its first start; a name alone is a new, registered user, and `own` never is one. And
// no company goes to another user with "Join another profile" (joinProfile). With the switch off, everything as before.
// Owns: these assertions only, on temporary PCs through the real handlers. Never: starts an app or reads the real data folders.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { companiesOfUser, createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, bound, startPerson } from '../../../src/runtime/root/person.ts';
import { handedCode, madeToJoin, profileEntries } from '../../../src/runtime/root/profiles.ts';
import { register } from '../../../src/runtime/rpc/handlers/companies.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { codeOf } from '../../../src/shared/company/codes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const table = new HandlerTable();
register(table);
const switched = usersApart.on;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-new-company-'));
after(() => { usersApart.on = switched; rmSync(tmp, { recursive: true, force: true }); });

const WINDOW = { kind: 'owner', person: true, desktop: true };
const PHONE = { kind: 'device', deviceId: 'dev_phone', secure: true };
const AGENT = { kind: 'owner', agentId: 'ag_tom' };
/** Trust AI: a known agent of the company reaches these handlers as the person in the app window does. */
const TRUST = {
  security: { current: () => ({ mode: 'trust' }), check: () => 'open', gate: async () => ({ ok: true }) },
  org: { get: () => ({ name: 'Tom' }) }, settings: { get: () => ({ security: { mode: 'trust' } }), update() {} },
};
const NO_RECORD ={ code: 'unavailable', message: 'The record of this PC\'s profiles cannot be read. Nothing was changed.' };

/** Kim, added here, has the first company; company-2 is from before there were users to choose; Sam was added too and has company-3. */
function pc(t: TestContext, on = true) {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const companies = { first, dir: first + ' Companies' };
  const at = (id: string | null) => ({ dataDir: id === null ? first : path.join(companies.dir, id), companies });
  const make = (id: string | null, user: string, name: string) => {
    mkdirSync(at(id).dataDir, { recursive: true });
    writeFileSync(path.join(at(id).dataDir, 'settings.json'), JSON.stringify({ profile: { name, company: name + ' Works' } }));
    const owner = { id: user, storeId: randomUUID() };
    bind(at(id).dataDir, owner);
    return owner;
  };
  mkdirSync(first, { recursive: true });
  const kim = make(null, createLocalUser(at(null), 'Kim Reed').id, 'Kim Reed');
  const old = make('company-2', randomUUID(), 'Alex Moss');
  const sam = make('company-3', createLocalUser(at(null), 'Sam Hill').id, 'Sam Hill');
  usersApart.on = on;
  t.after(() => { usersApart.on = switched; });
  const opened: Array<{ id: string | null }> = [];
  const call = async (from: string | null, method: 'companies.open' | 'profiles.createCompany' | 'profiles.join', params: unknown, scope: object = WINDOW) => {
    const host = { app: at(from), openCompany: async (args: { id: string | null }) => { opened.push(args); return { ok: true, id: args.id }; } };
    const services = { host, ...TRUST };
    return await table.get(method)!.handler(params as never, { scope, services, signal: new AbortController().signal } as never) as { id: string };
  };
  const owner = (id: string) => { const { id: user, storeId } = bound(at(id))!; return { id: user, storeId }; };
  const registered = () => readdirSync(path.join(companies.dir, '.profiles', 'local')).sort();
  const names = () => readdirSync(companies.dir).filter((name) => name.startsWith('company-')).sort();
  const together = (id: string | null) => companiesOfUser(at(id)).map((entry) => entry.id);
  return { at, kim, old, sam, opened, make, call, owner, registered, names, together };
}

test('a company opened new is of the user of the company it was opened in, before its first start', async (t) => {
  const { at, kim, opened, call, owner, together } = pc(t);
  for (const [index, scope] of [WINDOW, PHONE, AGENT].entries()) {
    const id = `company-${4 + index}`;
    const start = (['new', 'join', undefined] as const)[index];
    assert.equal((await call(null, 'companies.open', { create: true, ...(start ? { start } : {}) }, scope)).id, id);
    assert.deepEqual(opened.pop(), { id, create: true, ...(start ? { start } : {}) });
    assert.deepEqual(owner(id), kim);
    assert.equal(madeToJoin(at(id)), start === 'join');
  }
  await call(null, 'companies.open', { create: true, id: 'company-12' });
  assert.deepEqual([opened.pop(), owner('company-12')], [{ id: 'company-12', create: true }, kim], 'in the folder asked for');
  assert.deepEqual(together(null), [null, 'company-4', 'company-5', 'company-6', 'company-12']);
  assert.deepEqual(startPerson(at('company-4')).id, kim.id, 'its first start keeps it');
});

test('an id that has a folder already: a leftover without a company becomes this user\'s, a company stays whose it is', async (t) => {
  const { at, kim, sam, opened, call, owner } = pc(t);
  mkdirSync(path.join(at('company-7').dataDir, 'logs'), { recursive: true });
  await call(null, 'companies.open', { create: true, id: 'company-7' });
  assert.deepEqual(owner('company-7'), kim);
  await call(null, 'companies.open', { create: true, id: 'company-3' });
  assert.deepEqual(owner('company-3'), sam);
  assert.deepEqual(opened, [{ id: 'company-7', create: true }, { id: 'company-3', create: true }]);
});

test('from an older company, and with the switch off, main makes the folder and nothing names a user', async (t) => {
  for (const [on, from] of [[true, 'company-2'], [false, null]] as const) {
    const { opened, call, names } = pc(t, on);
    await call(from, 'companies.open', { create: true, start: 'join' });
    await call(from, 'companies.open', { create: true, id: 'company-9' });
    assert.deepEqual(opened, [{ id: null, create: true, start: 'join' }, { id: 'company-9', create: true }]);
    assert.deepEqual(names(), ['company-2', 'company-3']);
  }
});

test('a company whose own record cannot be read makes none: nobody could say whose it is', async (t) => {
  const { at, opened, call, names, registered } = pc(t);
  const before = registered();
  for (const broken of [() => writeFileSync(bindingFile(at(null).dataDir), '{'), () => { rmSync(bindingFile(at(null).dataDir)); mkdirSync(bindingFile(at(null).dataDir)); }]) {
    broken();
    await assert.rejects(call(null, 'companies.open', { create: true }), NO_RECORD);
    await assert.rejects(call(null, 'profiles.createCompany', { company: 'New Place', own: true, name: 'Kim Reed' }), NO_RECORD);
  }
  assert.deepEqual([opened, names(), registered()], [[], ['company-2', 'company-3'], before]);
});

test('a name alone is a new user: registered, with a company that no other user sees', async (t) => {
  const { at, opened, call, owner, registered, together } = pc(t);
  const before = registered();
  for (const [scope, id] of [[WINDOW, 'company-4'], [AGENT, 'company-5']] as const) {
    assert.equal((await call(null, 'profiles.createCompany', { company: 'New Place', name: 'Ada Fern' }, scope)).id, id);
    assert.deepEqual(opened.pop(), { id, create: true, start: 'new' });
    const made = owner(id);
    assert.ok(registered().includes(made.id) && !before.includes(made.id));
    assert.equal(bound(at(id))!.company, 'New Place');
    assert.deepEqual(together(id), [id], 'also of the same name: another user');
  }
  assert.equal(registered().length, before.length + 2);
  assert.deepEqual([together(null), together('company-2')], [[null], ['company-2']]);

  await assert.rejects(call(null, 'profiles.createCompany', { company: 'New Place', name: ' ' }), WorkforceError);
  assert.equal(registered().length, before.length + 2, 'no name, no user');
});

test('with the switch off a name alone registers nobody', async (t) => {
  const { opened, call, owner, registered } = pc(t, false);
  const before = registered();
  await call(null, 'profiles.createCompany', { company: 'New Place', name: 'Ada Fern' });
  assert.deepEqual(opened, [{ id: 'company-4', create: true, start: 'new' }]);
  const { id, storeId } = owner('company-4');
  assert.equal(id, storeId);
  assert.deepEqual(registered(), before);
});

test('own: for the user who is here, however the window knows them, and never a new one', async (t) => {
  const { at, kim, old, sam, call, owner, registered, together } = pc(t);
  const before = registered();
  const code = await codeOf(randomUUID());
  const join = { start: 'join', code, own: true };
  for (const [params, id] of [[{ name: 'Kim Reed' }, 'company-4'], [{ profileId: kim.id }, 'company-5'], [{ profileId: sam.id }, 'company-6']] as const) {
    await call(null, 'profiles.createCompany', { ...join, ...params });
    assert.deepEqual(owner(id), kim, id);
    assert.equal(handedCode(at(id)), code);
  }
  // In an older company: another one of the older ones, whatever user the window may have shown.
  await call('company-2', 'profiles.createCompany', { ...join, name: 'Alex Moss' });
  await call('company-2', 'profiles.createCompany', { ...join, profileId: sam.id });
  await call('company-2', 'profiles.createCompany', { ...join, profileId: old.id });
  assert.deepEqual(owner('company-9'), old);
  assert.deepEqual(together('company-2'), ['company-2', 'company-7', 'company-8', 'company-9']);
  assert.deepEqual(together(null), [null, 'company-4', 'company-5', 'company-6']);
  assert.deepEqual(together('company-3'), ['company-3']);
  assert.deepEqual(registered(), before);
});

test('own from an older company that knows no name: the new one is made, has no card and stays with the older ones', async (t) => {
  const { at, kim, sam, make, opened, call, owner, registered, together } = pc(t);
  make('company-2', randomUUID(), '');
  const before = registered();
  const card = (id: string) => path.join(at(null).companies.dir, '.profiles', id + '.json');
  const join = { start: 'join', code: await codeOf(randomUUID()) };
  // the form sends the only named user it knows, "Add to this device" may know none
  for (const [params, id] of [[{ company: 'New Place', profileId: kim.id }, 'company-4'], [{ ...join, profileId: sam.id }, 'company-5'], [join, 'company-6']] as const) {
    assert.equal((await call('company-2', 'profiles.createCompany', { ...params, own: true })).id, id);
    assert.equal(opened.pop()!.id, id);
    assert.ok(![kim.id, sam.id].includes(owner(id).id), id);
    assert.equal(existsSync(card(owner(id).id)), false, 'its own setup asks for the name');
  }
  assert.equal(bound(at('company-4'))!.company, 'New Place');
  assert.deepEqual(together('company-4'), ['company-2', 'company-4', 'company-5', 'company-6']);
  assert.deepEqual([together(null), together('company-3'), registered()], [[null], ['company-3'], before]);

  await assert.rejects(call('company-2', 'profiles.createCompany', { company: 'New Place', own: true, name: ' ' }), { code: 'bad_request', message: 'Enter your name.' });
  usersApart.on = false;
  await assert.rejects(call('company-2', 'profiles.createCompany', { company: 'New Place', own: true }), { code: 'bad_request', message: 'Enter your name.' });
  assert.equal(existsSync(at('company-7').dataDir), false);
});

test('own where nobody was added yet: the name registers nobody, and the companies stay together once somebody is', async (t) => {
  const { at, call, together } = pc(t);
  const registry = path.join(at(null).companies.dir, '.profiles', 'local');
  rmSync(registry, { recursive: true });
  assert.equal((await call(null, 'profiles.createCompany', { company: 'New Place', own: true, name: 'Kim Reed' })).id, 'company-4');
  assert.equal(existsSync(registry), false);
  assert.equal(bound(at('company-4'))!.company, 'New Place');
  createLocalUser(at(null), 'Ada Fern');
  assert.deepEqual(together(null), [null, 'company-2', 'company-3', 'company-4']);
  assert.deepEqual(together('company-4'), together(null));
});

test('Join another profile: only between the older profiles, never with a user who was added here', async (t) => {
  const { at, kim, old, sam, make, call, owner } = pc(t);
  const older = make('company-4', randomUUID(), 'Alex M.');
  const refused = { code: 'not_found', message: 'Choose a profile on this PC.' };
  for (const [from, profileId] of [[null, sam.id], [null, old.id], ['company-2', kim.id], ['company-3', older.id]] as const) {
    await assert.rejects(call(from, 'profiles.join', { profileId }), refused, `${from} to ${profileId}`);
  }
  assert.deepEqual([bound(at(null))!.id, owner('company-2'), owner('company-3')], [kim.id, old, sam]);
  // the window hears it from the list: it offers none of them (ui/shell/LocalProfile.tsx otherProfiles)
  const added = () => profileEntries(at('company-2'), listCompanies(at('company-2'))).map((entry) => entry.userAdded);
  assert.deepEqual(added(), [true, undefined, true, undefined]);
  await call('company-2', 'profiles.join', { profileId: older.id });
  assert.equal(owner('company-2').id, older.id);

  usersApart.on = false;
  assert.deepEqual(added(), [undefined, undefined, undefined, undefined]);
  await call('company-2', 'profiles.join', { profileId: sam.id });
  assert.equal(owner('company-2').id, sam.id);
});

test('Join another profile while the folder of the added users cannot be looked into: with nobody', async (t) => {
  const refused = { code: 'not_found', message: 'Choose a profile on this PC.' };
  const { at, kim, old, sam, make, call, owner } = pc(t);
  const older = make('company-4', randomUUID(), 'Alex M.');
  const registry = path.join(at(null).companies.dir, '.profiles', 'local');
  rmSync(registry, { recursive: true });
  writeFileSync(registry, 'no folder');
  for (const [from, profileId] of [[null, old.id], ['company-2', kim.id], ['company-2', sam.id], ['company-2', older.id]] as const) {
    await assert.rejects(call(from, 'profiles.join', { profileId }), refused, `${from} to ${profileId}`);
  }
  assert.deepEqual([owner('company-2'), owner('company-3'), owner('company-4')], [old, sam, older]);
  assert.equal(bound(at(null))!.id, kim.id);
});

test('with the switch off, own changes nothing: the picked profile, or the name', async (t) => {
  const { sam, call, owner, registered, at } = pc(t, false);
  const before = registered();
  await call(null, 'profiles.createCompany', { company: 'New Place', own: true, profileId: sam.id });
  assert.deepEqual(owner('company-4'), sam);
  await call(null, 'profiles.createCompany', { company: 'New Place', own: true, name: 'Kim Reed' });
  const { id } = owner('company-5');
  assert.equal(JSON.parse(readFileSync(path.join(at(null).companies.dir, '.profiles', id + '.json'), 'utf8')).name, 'Kim Reed');
  assert.deepEqual(registered(), before);
  assert.ok(existsSync(bindingFile(at('company-5').dataDir)));
});
