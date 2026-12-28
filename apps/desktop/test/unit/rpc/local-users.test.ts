// Owns: the desktop picker's RPC boundary and action-time selection on temporary PCs.
// Never: starts an app, looks up a peer, or uses a real profile, credential or device.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { MethodName, ResultOf } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { codeLink, codeOf } from '../../../src/shared/company/codes.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { homeHere, endConnect } from '../../../src/runtime/person/home.ts';
import { pcMemoryDir } from '../../../src/runtime/knowledge/pc-memory.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, bound, LEGACY, type App } from '../../../src/runtime/root/person.ts';
import { dropHandedCode, handedCode, madeToJoin, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { register } from '../../../src/runtime/rpc/handlers/companies.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';

const table = new HandlerTable();
register(table);
const main: ClientScope = { kind: 'owner', main: true, person: true };
const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-picker-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

type Method = Extract<MethodName, `localUsers.${string}`>;
type PickerHost = { app: App; openCompany?: Host['openCompany'] };

async function call<M extends Method>(host: PickerHost, method: M, params: unknown, scope: ClientScope = main): Promise<ResultOf<M>> {
  const services = {
    host, security: { current: () => ({ mode: 'trust' }) },
    settings: { get: () => ({ profile: {}, security: { mode: 'trust' } }) },
    dispatcher: { activity: () => [] },
  };
  const ctx = { scope, services, signal: new AbortController().signal } as unknown as HandlerContext;
  return await table.get(method)!.handler(params as never, ctx) as ResultOf<M>;
}

const refused = (code: string) => (error: unknown) => error instanceof WorkforceError && error.code === code;

function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const dir = first + ' Companies';
  mkdirSync(first);
  const app = { dataDir: first, companies: { dir, first } };
  const here = randomUUID();
  bind(first, { id: here, storeId: LEGACY });
  writeFileSync(path.join(first, 'settings.json'), JSON.stringify({ profile: { name: 'Lou', company: 'Original' } }));
  const opened: Parameters<NonNullable<Host['openCompany']>>[0][] = [];
  const host: PickerHost = { app, openCompany: async (args) => {
    opened.push(args);
    return { ok: true, id: args.id ?? null };
  } };
  const at = (id: string) => ({ ...app, dataDir: path.join(dir, id) });
  return { here, app, host, first, dir, opened, at };
}

function actions(profileId: string): Array<[Method, unknown]> {
  return [
    ['localUsers.list', {}],
    ['localUsers.link', { setup: true }],
    ['localUsers.link', { profileId, home: null }],
    ['localUsers.create', { name: 'Lou' }],
    ['localUsers.home', { profileId }],
    ['localUsers.open', { profileId, id: null }],
    ['localUsers.start', { profileId, company: 'Studio' }],
    ['localUsers.start', { profileId, start: 'join', code: 'pending' }],
  ];
}

test('only the main port reaches the local picker, even in Trust AI mode', async () => {
  let reads = 0;
  const host = { get app(): App { reads++; throw new Error('Unexpected root access'); } };
  const others: ClientScope[] = [
    { kind: 'owner', desktop: true, person: true }, { kind: 'owner', person: true }, { kind: 'owner' },
    { kind: 'owner', agentId: 'helper' }, { kind: 'agent', agentId: 'helper', runId: 'run' },
    { kind: 'device', deviceId: 'phone', secure: true }, { kind: 'peer', deviceId: 'pc' },
    { kind: 'person', deviceId: 'phone', personId: 'member', tokenId: 'session', secure: true },
    { kind: 'owner', main: true }, { kind: 'owner', main: true, person: true, agentId: 'helper' },
    { kind: 'owner', main: true, person: true, agentName: 'helper' },
    { kind: 'owner', main: true, person: true, desktop: true }, { kind: 'owner', main: true, person: true, guest: true },
  ];
  for (const [method, params] of actions(randomUUID())) {
    assert.equal(table.needOf(method), 'person-secure');
    assert.deepEqual(table.get(method)?.rule, { secure: true });
    for (const scope of others) await assert.rejects(call(host, method, params, scope), refused('forbidden'));
  }
  assert.equal(reads, 0);
});

test('main needs a companies root and a launcher before reserving a destination', async () => {
  for (const [method, params] of actions(randomUUID())) {
    await assert.rejects(call({ app: { dataDir: tmp } }, method, params), refused('unavailable'));
  }
  const { host, app, dir } = pc();
  const { profile } = await call(host, 'localUsers.create', { name: 'Lou' });
  await assert.rejects(call({ app }, 'localUsers.start', { profileId: profile.id, company: 'Studio' }), refused('unavailable'));
  assert.equal(listCompanies(app).length, 1);
  assert(!existsSync(path.join(dir, 'logins')));
});

test('picker schemas require explicit choices; only Connect takes a code', async () => {
  const profileId = randomUUID();
  const invalid: Array<[Method, unknown]> = [
    ['localUsers.list', { facts: true }],
    ['localUsers.link', { setup: true, profileId }],
    ['localUsers.create', { name: 'Lou', profileId }],
    ['localUsers.create', { name: 'Lou', photo: null }],
    ['localUsers.home', { name: 'Lou' }],
    ['localUsers.open', { profileId }],
    ['localUsers.open', { profileId, id: null, create: true }],
    ['localUsers.start', { company: 'Studio', name: 'Lou' }],
    ['localUsers.start', { profileId, company: 'Studio', background: true }],
    ['localUsers.start', { profileId, start: 'join' }],
    ['localUsers.start', { profileId, code: 'pending' }],
    ['localUsers.start', { profileId, start: 'join', code: 'pending', company: 'Studio' }],
  ];
  for (const [method, params] of invalid) {
    await assert.rejects(call({ app: { dataDir: tmp } }, method, params), refused('bad_request'));
  }
});

test('two users of one name get separate homes and only the fields needed by main', async () => {
  const { host, app, first, here, opened } = pc();
  const photo = 'data:image/jpeg;base64,abcd';
  saveProfile(app, 'Lou', photo, 'a'.repeat(64));
  const before = readFileSync(bindingFile(first));
  const fresh = await call(host, 'localUsers.create', { name: ' Lou ' });
  const profileId = fresh.profile.id;
  assert(profileId !== here);
  assert.equal(fresh.profile.name, 'Lou');
  assert.deepEqual(Object.keys(fresh.profile).sort(), ['id', 'name']);
  assert.deepEqual(fresh.companies, []);
  const { users } = await call(host, 'localUsers.list', {});
  assert.equal(users.length, 2);
  assert(users.every((user) => user.name === 'Lou'));
  assert(users.some((user) => user.id === profileId && !user.photo));
  const original = users.find((user) => user.id === here)!;
  assert.deepEqual(Object.keys(original).sort(), ['id', 'name', 'photo']);
  assert(original.photo === photo);
  const own = await call(host, 'localUsers.home', { profileId: here });
  assert.deepEqual(Object.keys(own.profile).sort(), ['id', 'name', 'photo']);
  assert.equal(own.companies.length, 1);
  const row = own.companies[0];
  assert(Object.keys(row).every((key) => ['id', 'label', 'created'].includes(key)));
  assert(row.id === null && row.label === 'Original');
  await assert.rejects(call(host, 'localUsers.open', { profileId, id: null }), refused('not_found'));
  assert.equal(opened.length, 0);
  assert(before.equals(readFileSync(bindingFile(first))));
  assert.equal(listCompanies(app).length, 1);
});

test('open rechecks the first and later companies after reassignment, removal and disappearance', async () => {
  const { host, here, first, opened, at } = pc();
  const profileId = (await call(host, 'localUsers.create', { name: 'Lou' })).profile.id;
  const second = at('studio').dataDir;
  mkdirSync(second, { recursive: true });
  bind(second, { id: here, storeId: LEGACY });
  const home = await call(host, 'localUsers.home', { profileId: here });
  assert.equal(home.companies.length, 2);
  for (const { id } of home.companies) {
    await call(host, 'localUsers.open', { profileId: here, id });
    assert.deepEqual(opened.pop(), { id });
    const data = id === null ? first : second;
    bind(data, { id: profileId, storeId: LEGACY });
    await assert.rejects(call(host, 'localUsers.open', { profileId: here, id }), refused('not_found'));
    await call(host, 'localUsers.open', { profileId, id });
    assert.deepEqual(opened.pop(), { id });
    writeFileSync(path.join(data, REMOVED_FILE), '{}');
    await assert.rejects(call(host, 'localUsers.open', { profileId, id }), refused('not_found'));
    rmSync(data, { recursive: true });
    await assert.rejects(call(host, 'localUsers.open', { profileId, id }), refused('not_found'));
    assert(!existsSync(data));
    assert.equal(opened.length, 0);
  }
  assert.deepEqual((await call(host, 'localUsers.home', { profileId })).companies, []);
});

test('a user with older profile ids opens every company of theirs through any of them, and no added user\'s', async (t) => {
  const prior = usersApart.on;
  usersApart.on = true;
  t.after(() => { usersApart.on = prior; });
  const { host, here, opened, at } = pc();
  const other = randomUUID(), store = randomUUID();
  const own = (id: string, owner: { id: string; storeId: string }) => { mkdirSync(at(id).dataDir, { recursive: true }); bind(at(id).dataDir, owner); };
  own('company-2', { id: other, storeId: store });
  writeFileSync(path.join(at('company-2').dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'Lou', company: 'Second' } }));
  const added = (await call(host, 'localUsers.create', { name: 'Sam' })).profile.id;
  own('company-3', { id: added, storeId: added });
  assert.deepEqual((await call(host, 'localUsers.list', {})).users.map((row) => row.id).sort(), [here, added].sort());
  for (const profileId of [here, other]) {
    for (const id of [null, 'company-2']) {
      await call(host, 'localUsers.open', { profileId, id });
      assert.deepEqual(opened.pop(), { id });
    }
    await assert.rejects(call(host, 'localUsers.open', { profileId, id: 'company-3' }), refused('not_found'));
  }
  await assert.rejects(call(host, 'localUsers.open', { profileId: added, id: 'company-2' }), refused('not_found'));
  const { id } = await call(host, 'localUsers.start', { profileId: other, company: 'Studio' });
  const owner = bound(at(id!));
  assert(owner?.id === other && owner.storeId === store, 'a new company has one profile and its store');
});

test('new company and Connect both use the selected user, not the launching company', async () => {
  for (const join of [false, true]) {
    const { host, first, here, opened, at } = pc();
    const before = readFileSync(bindingFile(first));
    const profileId = (await call(host, 'localUsers.create', { name: 'Lou' })).profile.id;
    const code = await codeOf(randomUUID());
    const input = join ? { profileId, start: 'join', code: ' ' + code + ' ' } : { profileId, company: 'Studio' };
    const { id } = await call(host, 'localUsers.start', input);
    assert(id);
    assert.equal(opened.length, 1);
    assert.deepEqual(opened[0], { id, create: true, start: join ? 'join' : 'new' });
    const destination = at(id);
    const owner = bound(destination);
    assert(owner?.id === profileId && owner.storeId === profileId && owner.id !== here);
    assert.equal(madeToJoin(destination), join);
    if (join) {
      assert(handedCode(destination) === code);
      dropHandedCode(destination);
    } else assert.equal(owner.company, 'Studio');
    assert(handedCode(destination) === undefined);
    assert(before.equals(readFileSync(bindingFile(first))));
  }
});

test('a pair link keeps the company it names on its way to the new window', async () => {
  const { host, at } = pc();
  const profileId = (await call(host, 'localUsers.create', { name: 'Lou' })).profile.id;
  const link = codeLink(await codeOf(randomUUID()), Buffer.alloc(32, 7).toString('base64url'));
  const { id } = await call(host, 'localUsers.start', { profileId, start: 'join', code: ` ${link} ` });
  assert.equal(handedCode(at(id!)), link);
  await assert.rejects(call(host, 'localUsers.start', { profileId, start: 'join', code: link.replace('#', '#x') }), refused('bad_request'));
});

test('invalid input or lost selection reserves nothing; a failed launch is not replayed', async () => {
  const { host, app, opened } = pc();
  const profileId = (await call(host, 'localUsers.create', { name: 'Lou' })).profile.id;
  await assert.rejects(call(host, 'localUsers.start', { profileId, start: 'join', code: 'pending' }), refused('bad_request'));
  await assert.rejects(call(host, 'localUsers.start', { profileId: randomUUID(), company: 'Studio' }), refused('not_found'));
  assert.equal(opened.length, 0);
  assert.equal(listCompanies(app).length, 1);
  let attempts = 0;
  host.openCompany = async () => { attempts++; throw new WorkforceError('unavailable', 'Window closed.'); };
  await assert.rejects(call(host, 'localUsers.start', { profileId, company: 'Studio' }), refused('unavailable'));
  const home = await call(host, 'localUsers.home', { profileId });
  assert.equal(home.companies.length, 1);
  assert.equal(attempts, 1);
});

test('repeated link and Back keep separate drafts out of the picker, also after restarting', async t => {
  const prior = usersApart.on;
  usersApart.on = true;
  t.after(() => { usersApart.on = prior; });
  const { host, app, first, here, opened, at } = pc();
  const before = readFileSync(bindingFile(first));
  const drafts = new Set<string>();
  for (const setup of [true, false, true]) {
    const { id } = await call(host, 'localUsers.link', { setup });
    assert.ok(id);
    assert.deepEqual(opened.pop(), { id });
    const target = at(id);
    const person = bound(target)!;
    assert.notEqual(person.id, here);
    assert.equal(person.id, person.storeId);
    assert.ok(!drafts.has(person.id));
    drafts.add(person.id);
    assert.notEqual(pcMemoryDir(app), pcMemoryDir(target));
    assert.equal(path.basename(pcMemoryDir(target)!), person.id);
    assert.deepEqual(homeHere(target), setup ? { begin: 'connect', setup: true } : { begin: 'connect' });
    assert.equal(listCompanies(app).length, 1);
    const profileId = person.id;
    const restart = { ...host, app: { ...app } };
    assert.deepEqual((await call(restart, 'localUsers.list', {})).users.map(user => user.id), [here]);
    await assert.rejects(call(restart, 'localUsers.home', { profileId }), refused('not_found'));
    await assert.rejects(call(restart, 'localUsers.link', { profileId: here, home: id }), refused('not_found'));
    await assert.rejects(call(restart, 'localUsers.link', { profileId, home: id, setup: true }), refused('not_found'));
    endConnect(target);
    assert.deepEqual(homeHere(at(id)), {});
    assert.deepEqual((await call(restart, 'localUsers.list', {})).users.map(user => user.id), [here]);
    assert.deepEqual(readFileSync(bindingFile(first)), before);
  }
});
