// One company once per PC, as the picker of this PC's users says it: a code of a company that a folder here holds already
// makes no folder and asks nobody, and the picker says only whether that company is the picked user's own. One made-up PC with
// real company folders for Kim and Lou, devices of rig.ts, the runtime's own handlers and main's controller.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { localUsersController } from '../../../src/main/local-users-controller.ts';
import type { RpcClient } from '../../../src/main/runtime/rpc-client.ts';
import { alreadyHere, alreadyHereText, WITH_ANOTHER_USER } from '../../../src/runtime/remote/already-here.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, type App } from '../../../src/runtime/root/person.ts';
import { createForLocalUser, createForProfile, handedCode, localProfile, profileEntries, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { register as companies } from '../../../src/runtime/rpc/handlers/companies.ts';
import { register as remote } from '../../../src/runtime/rpc/handlers/remote.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MethodName } from '../../../src/shared/api/methods.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { LOCAL_USERS_ON } from '../../../src/shared/model/local-user-picker.ts';
import { CALLERS, sent, settle, TRUST, World, type Dev } from './rig.ts';

const table = new HandlerTable();
companies(table);
remote(table);
const yours = { view: 'error', reason: 'yours' };
const held = { view: 'error', reason: 'held' };

/** Lou has the first folder and `lous`, Kim has `kims`. `added`: Kim was added to this PC as a user, else only `kims` has the name. */
function pc(t: TestContext, added = false) {
  const root = mkdtempSync(path.join(tmpdir(), 'held-once-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = path.join(root, 'Autark');
  const dir = first + ' Companies';
  mkdirSync(first);
  const app = (id: string | null): App => ({ dataDir: id === null ? first : path.join(dir, id), companies: { dir, first } });
  const entries = () => profileEntries(app(null), listCompanies(app(null)));
  const lou = randomUUID();
  bind(first, { id: lou, storeId: lou });
  saveProfile(app(null), 'Lou');
  const lous = createForProfile(app(null), entries(), { company: 'Workshop', profileId: lou });
  const kims = added ? createForLocalUser(app(null), { profileId: createLocalUser(app(null), 'Kim').id, company: 'Kims' })
    : createForProfile(app(null), entries(), { company: 'Kims', name: 'Kim' });
  const kim = localProfile(app(kims))!.id;
  const names = new Map([[lou, 'Lou'], [kim, 'Kim']]);
  return {
    app, lous, kims,
    /** The company of `dev` is in this folder too: a copy that does not run. */
    holds(id: string | null, dev: Dev): void {
      const db = new DatabaseSync(path.join(app(id).dataDir, 'workforce.db'));
      db.exec('CREATE TABLE kv (ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (ns, key)) STRICT');
      db.prepare('INSERT INTO kv VALUES (?, ?, ?, ?)').run('company', 'key', JSON.stringify({ pub: dev.company.keys.pub(), cipher: 'sealed', gen: 0, madeAt: 1 }), 1);
      db.close();
    },
    /** All that a refusal must leave alone: the folders, whose each one is, and the codes that wait in them. */
    state: () => ({
      folders: readdirSync(dir).filter((name) => !name.endsWith('.workforce-lock')).sort(),
      users: entries().map(({ id, profile }) => [id, names.get(profile?.id ?? '')]),
      codes: entries().flatMap(({ id }) => handedCode(app(id)) ?? []),
    }),
  };
}

/** The picker of the company in folder `here`, which runs as `dev`. An error reaches main the way the port brings it. */
function picker(app: App, dev: Dev) {
  const opened: unknown[] = [];
  const services = {
    host: { app, openCompany: async (args: { id?: string | null }) => { opened.push(args); return { ok: true, id: args.id ?? null }; } },
    ...TRUST,
  };
  async function call(method: MethodName, params: unknown, scope: ClientScope): Promise<unknown> {
    const ctx = { scope, services, extras: { remote: dev.remote }, signal: new AbortController().signal } as unknown as HandlerContext;
    try { return await table.get(method)!.handler(params as never, ctx); }
    catch (error) {
      const { code, message, ...extra } = sent(error);
      throw new WorkforceError(code, message, extra);
    }
  }
  const asMain = (method: MethodName, params: unknown) => call(method, params, { kind: 'owner', main: true, person: true });
  const { handle } = localUsersController({ call: asMain as RpcClient['call'] });
  return {
    opened,
    /** What the look for `code` answers this caller. */
    refusal: (code: string, scope: ClientScope) => call('remote.find', { code }, scope).then(() => assert.fail('found'), sent),
    async join(user: string, code: string) {
      const list = await handle({ op: 'list' });
      assert.equal(list.view, 'list');
      const home = await handle({ op: 'select', row: list.users.find(({ name }) => name === user)!.row });
      assert.equal(home.view, 'home');
      return handle({ op: 'join', code });
    },
  };
}

/** The device `Beta` of folder `here`, which knows what the other folders of this PC hold. */
const beta = (world: World, app: App) => world.add('Beta', 'http://10.0.0.2:47812', { alreadyHere: (key) => alreadyHere(app, key) });

for (const place of ['first', 'lous', 'kims'] as const) {
  test(`a company that another folder here holds (${place}): whoever is picked gets one plain answer, and nothing is made or asked`, async (t) => {
    const p = pc(t);
    const world = new World();
    const alpha = await world.add('Alpha', 'http://10.0.0.1:47812');
    const at = place === 'first' ? null : p[place];
    p.holds(at, alpha);
    const here = p.app(at === null ? p.kims : null); // the picker belongs to another folder
    const dev = await beta(world, here);
    const { opened, join } = picker(here, dev);
    const before = p.state();
    const code = alpha.company.ids().companyId!;
    assert.deepEqual(await join('Kim', code), place === 'kims' ? yours : held);
    assert.deepEqual(await join('Lou', code), place === 'kims' ? held : yours);
    await settle();
    assert.deepEqual(p.state(), before);
    assert.deepEqual(before.codes, []);
    assert.deepEqual(opened, []);
    assert.deepEqual(alpha.remote.state().incoming, []);
    assert.equal(dev.remote.state().outgoing, undefined);
  });
}

for (const on of [true, false]) for (const [from, to, name, other] of [
  ['first', 'lous', 'Workshop', false], ['lous', 'first', 'Harbour', false], ['first', 'kims', 'Kims', true], ['kims', 'first', 'Harbour', true],
] as const) {
  test(`a code whose devices are of a company here: its folder is told as far as it is the caller's own, or to the person at this PC (${from} to ${to}, ${on ? 'on' : 'off'})`, async (t) => {
    usersApart.on = on;
    t.after(() => { usersApart.on = LOCAL_USERS_ON; });
    const p = pc(t, true);
    for (const [folder, user, company] of [[null, 'Lou', 'Harbour'], [p.lous, 'Lou', 'Workshop'], [p.kims, 'Kim', 'Kims']] as const) {
      writeFileSync(path.join(p.app(folder).dataDir, 'settings.json'), JSON.stringify({ profile: { name: user, company } }));
    }
    const id = (place: typeof from | typeof to) => (place === 'first' ? null : p[place]);
    const world = new World();
    const alpha = await world.add('Alpha', 'http://10.0.0.1:47812');
    p.holds(id(to), alpha);
    const { opened, join, refusal } = picker(p.app(id(from)), await beta(world, p.app(id(from))));
    const before = p.state();
    const code = alpha.company.ids().companyId!;
    for (const { who, here, scope } of CALLERS) {
      assert.deepEqual(await refusal(code, scope), {
        code: 'conflict', message: on && other ? WITH_ANOTHER_USER : alreadyHereText(name),
        ...(here || !on || !other ? { details: { heldBy: id(to) } } : {}),
      }, who);
    }
    // a join says it without the folder, to whoever asked for it
    const joins = await world.add('Gamma', 'http://10.0.0.3:47812', { setUp: false, alreadyHere: (key) => alreadyHere(p.app(id(from)), key) });
    for (const input of [{ code, name: 'Gina' }, { code, agent: true }]) {
      const told = await joins.remote.connect(input).then(() => assert.fail('asked'), sent);
      assert.deepEqual(told, { code: 'conflict', message: on && other ? WITH_ANOTHER_USER : alreadyHereText(name) });
    }
    assert.deepEqual(alpha.remote.state().incoming, []);
    // so the picker says whose it is wherever it was opened
    assert.deepEqual(await join('Kim', code), to === 'kims' ? yours : held);
    assert.deepEqual(await join('Lou', code), to === 'kims' ? held : yours);
    assert.deepEqual(p.state(), before);
    assert.deepEqual(opened, []);
  });
}

/** Alpha runs in Lou's first folder; Bea joined it with a device of her own, whose My ID names Alpha too. */
async function withBea(p: ReturnType<typeof pc>) {
  const world = new World();
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812', { alreadyHere: (key) => alreadyHere(p.app(null), key) });
  const bea = await world.add('Bea', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(bea, alpha.company.ids().companyId!, 'Bea');
  await alpha.remote.decide(alpha.remote.state().incoming[0].id, true);
  await settle(20);
  const code = bea.company.ids().myId!;
  assert.ok(code && code !== alpha.company.ids().myId, 'a code of somebody else in the same company');
  return { alpha, bea, code };
}

test('the very company the picker belongs to, by any of its codes: refused before a folder is made', async (t) => {
  const p = pc(t);
  const { alpha, bea, code } = await withBea(p);
  const { opened, join } = picker(p.app(null), alpha);
  const before = p.state();
  for (const one of [code, alpha.company.ids().companyId!, alpha.company.ids().myId!]) {
    assert.deepEqual(await join('Kim', one), held);
    assert.deepEqual(await join('Lou', one), yours);
  }
  await assert.rejects(alpha.remote.find(code), { code: 'conflict', message: 'You already have this company on this PC.' });
  await settle();
  assert.deepEqual(p.state(), before);
  assert.deepEqual(before.codes, []);
  assert.deepEqual(opened, []);
  assert.deepEqual([...alpha.remote.state().incoming, ...bea.remote.state().incoming], []);
});

test('a device that was taken out of its company can add that company again', async (t) => {
  const p = pc(t);
  const { alpha, code } = await withBea(p);
  Object.assign(alpha.remote['deps'], { removed: () => ({ at: 1 }) });
  const { opened, join } = picker(p.app(null), alpha);
  assert.deepEqual(await join('Lou', code), { view: 'opened' });
  assert.equal(opened.length, 1);
});

test('a company this PC does not have: one new folder, made for the picked user, waits with the code', async (t) => {
  const p = pc(t);
  const world = new World();
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812');
  const { opened, join } = picker(p.app(null), await beta(world, p.app(null)));
  const before = p.state();
  const code = alpha.company.ids().companyId!;
  assert.deepEqual(await join('Kim', code), { view: 'opened' });
  const { users, codes } = p.state();
  assert.equal(users.length, before.users.length + 1);
  const [made] = users.filter(([id]) => !before.users.some(([old]) => old === id));
  assert.equal(made[1], 'Kim');
  assert.deepEqual(codes, [code]);
  assert.deepEqual(opened, [{ id: made[0], create: true, start: 'join' }]);
});
