// Owns: the users of this PC as the company window's menu gets and opens them (companies.list `users`, profiles.open,
// profiles.createCompany for a user without a company), on temporary PCs.
// Never: starts an app, looks up a peer, or uses a real profile, credential or device.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, beforeEach, test } from 'node:test';
import type { MethodName, ResultOf } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { homeHere } from '../../../src/runtime/person/home.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, bound, LEGACY, type App } from '../../../src/runtime/root/person.ts';
import { register } from '../../../src/runtime/rpc/handlers/companies.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';

const table = new HandlerTable();
register(table);
const window: ClientScope = { kind: 'owner', desktop: true, person: true };
const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-users-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const prior = usersApart.on;
beforeEach(() => { usersApart.on = true; });
afterEach(() => { usersApart.on = prior; });

type MenuHost = { app: App; openCompany?: Host['openCompany'] };

async function call<M extends MethodName>(host: MenuHost, method: M, params: unknown, scope: ClientScope = window): Promise<ResultOf<M>> {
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
  const host: MenuHost = { app, openCompany: async (args) => { opened.push(args); return { ok: true, id: args.id ?? null }; } };
  return { here, app, host, first, opened, at: (id: string) => ({ ...app, dataDir: path.join(dir, id) }) };
}

test('a user is opened only by the person in this PC\'s window, even in Trust AI mode', async () => {
  const { host, here, opened } = pc();
  const others: ClientScope[] = [
    { kind: 'owner', person: true }, { kind: 'owner' }, { kind: 'owner', agentId: 'helper' }, { kind: 'agent', agentId: 'helper', runId: 'run' },
    { kind: 'device', deviceId: 'phone', secure: true }, { kind: 'peer', deviceId: 'pc' },
    { kind: 'owner', desktop: true, person: true, agentId: 'helper' }, { kind: 'owner', desktop: true, person: true, guest: true },
  ];
  for (const params of [{ profileId: here }, { begin: 'new' }, { begin: 'connect', setup: true }]) {
    for (const scope of others) await assert.rejects(call(host, 'profiles.open', params, scope), refused('forbidden'));
  }
  assert.deepEqual(opened, []);
});

test('the window\'s list names every user, also one without a company; nobody else gets it', async () => {
  const { host, app, here } = pc();
  const kim = createLocalUser(app, 'Kim');
  const { users } = await call(host, 'companies.list', {});
  assert.deepEqual(users?.map(({ id, name }) => [id, name]).sort(), [[here, 'Lou'], [kim.id, 'Kim']].sort());
  for (const scope of [{ kind: 'agent', agentId: 'helper', runId: 'run' }, { kind: 'device', deviceId: 'phone', secure: true }] as ClientScope[]) {
    assert.equal((await call(host, 'companies.list', {}, scope)).users, undefined);
  }
});

test('opening a user: their company, or one home of their own that is used again', async () => {
  const { host, app, here, opened } = pc();
  await call(host, 'profiles.open', { profileId: here });
  assert.deepEqual(opened.pop(), { id: null });
  const kim = createLocalUser(app, 'Kim');
  await call(host, 'profiles.open', { profileId: kim.id });
  await call(host, 'profiles.open', { profileId: kim.id });
  const [one, two] = opened;
  assert.ok(one.id && one.id === two.id);
  await assert.rejects(call(host, 'profiles.open', { profileId: randomUUID() }), refused('not_found'));
});

test('a new user and a My ID each begin in a home of their own, and the launching company stays as it is', async () => {
  const { host, app, first, here, at, opened } = pc();
  const before = readFileSync(bindingFile(first));
  const seen = new Set<string>([here]);
  for (const [params, home] of [
    [{ begin: 'new' }, { begin: 'new' }], [{ begin: 'connect' }, { begin: 'connect' }], [{ begin: 'connect', setup: true }, { begin: 'connect', setup: true }],
  ] as const) {
    const { id } = await call(host, 'profiles.open', params);
    assert.deepEqual(opened.pop(), { id });
    const person = bound(at(id!))!;
    assert.ok(!seen.has(person.id));
    seen.add(person.id);
    assert.deepEqual(homeHere(at(id!)), home);
  }
  assert.equal(listCompanies(app).length, 1);
  assert.deepEqual((await call(host, 'companies.list', {})).users?.map(({ id }) => id), [here], 'unfinished ones are not listed');
  assert.deepEqual(readFileSync(bindingFile(first)), before);
});

test('a new company for a user without one goes straight into its setup', async () => {
  const { host, app, at, opened } = pc();
  const kim = createLocalUser(app, 'Kim');
  const { id } = await call(host, 'profiles.createCompany', { profileId: kim.id, company: 'Studio' });
  assert.deepEqual(opened, [{ id, create: true, start: 'new' }]);
  const owner = bound(at(id!))!;
  assert.deepEqual([owner.id, owner.company], [kim.id, 'Studio']);
  await assert.rejects(call(host, 'profiles.createCompany', { profileId: randomUUID(), company: 'Studio' }), refused('not_found'));
  await assert.rejects(call(host, 'profiles.createCompany', { profileId: kim.id, start: 'join', code: 'pending' }), refused('bad_request'));
});
