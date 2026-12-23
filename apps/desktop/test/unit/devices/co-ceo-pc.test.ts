// A PC of another CEO of the company, linked with this one: it works with the company's data and turns, and has no part in
// what is this PC's own person's – files, commands, screen, browser, updates, security answers, tab positions. With one
// CEO every linked PC of the company is theirs, as ever; whose a PC is, is read from its row at every call.
// Owns: these assertions, over the real mesh and the real numbers island. Never: a member's PC (their own tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { record } from './sync-net.ts';
import { idOf, linkedPair } from './mesh-nodes.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { registerDeviceHandlers } from '../../../src/runtime/devices/tools.ts';
import { registerSideView } from '../../../src/runtime/devices/side-view.ts';
import { RemotePaths } from '../../../src/runtime/devices/sync/paths.ts';
import { LiveSync } from '../../../src/runtime/devices/sync/live.ts';
import { FeedNotices } from '../../../src/runtime/devices/sync/notices.ts';
import { serveUpdate, updateOn } from '../../../src/runtime/devices/sync/update.ts';
import { chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { currentWakeFile } from '../../../src/runtime/devices/wake-keeper.ts';
import { relayAnswer, serveAnswer } from '../../../src/runtime/security/answer-relay.ts';
import { addShare, callerPerson } from '../../../src/runtime/pane/shares.ts';
import { minePc } from '../../../src/runtime/pane/put.ts';
import { pcsOf } from '../../../src/runtime/pane/targets.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import { silentLog } from './fakes.ts';

const [STAN, LENA, MAX] = [1, 2, 3];
const user = (n: number, ref: string, role: 'ceo' | 'member', extra: Partial<UserEntry> = {}): UserEntry => ({ n, kind: 'human', name: ref, role, ref, status: 'active', addedAt: n, ...extra });
const TWO_CEOS = [user(STAN, 'human', 'ceo'), user(LENA, 'per_lena', 'ceo'), user(MAX, 'per_max', 'member')];
const ONE_CEO = [user(STAN, 'human', 'ceo'), user(LENA, 'per_lena', 'member'), user(MAX, 'per_max', 'member')];
const entry = (n: number, owner: number, ref: string, key = `key_${ref}`): DeviceEntry => ({ n, user: owner, kind: 'pc', name: ref, key, commOnly: false, addedAt: 100 + n, ref });
const code = (wanted: string) => (error: unknown) => (error as { code?: string }).code === wanted;
const signal = new AbortController().signal;

/** Whose the linked devices are: a row that was there before the lists keeps its user in `join`. */
function whose(db: { run(sql: string, params: Array<string | number | null>): unknown }, owners: Record<string, number | null>): void {
  for (const [id, n] of Object.entries(owners)) db.run('UPDATE devices SET user_n = ? WHERE id = ?', [n, id]);
}

/** Stan's PC, linked with his second PC, Lena's, a member's, and one whose row names no user. */
function desk(users = TWO_CEOS) {
  const h = harness();
  const repo = new DevicesRepo(h.db);
  repo.upsert(record('stan_pc', { self: true }));
  for (const id of ['stan_two', 'lena_pc', 'nobodys_pc']) repo.upsert(record(id));
  repo.upsert(record('max_pc', { personId: 'per_max' }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  const lenas = entry(3, LENA, 'lena_pc');
  numbers.join({ users, devices: [entry(1, STAN, 'stan_pc'), entry(2, STAN, 'stan_two'), lenas, entry(4, MAX, 'max_pc')] }, { user: STAN, device: 1 });
  whose(h.db, { stan_two: STAN, lena_pc: LENA, max_pc: MAX, nobodys_pc: null });
  const people = new PeopleRepo(h.db);
  for (const one of users) if (one.ref !== 'human') people.save({ id: one.ref!, name: one.name, title: '', avatar: { kind: 'initials', value: 'X' }, status: 'active', owner: false, role: one.role as 'ceo' | 'member', scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  const calls: Array<{ to: string; method: string; params: Record<string, unknown> }> = [];
  const net = { reply: (_to: string): unknown => ({ ok: true }) };
  h.services.devices = {
    self: () => repo.self()!, list: () => repo.list(), online: () => true,
    call: async (to: string, method: string, params: Record<string, unknown>) => { calls.push({ to, method, params }); return net.reply(to); },
  } as never;
  const run = (id: string, chat?: string) => h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status, started_at) VALUES (?, 'ag_tom', ?, 'message', 'running', 1)`, [id, chat ?? null]);
  /** The row corrected: whose Lena's PC is. */
  const give = (to: number) => numbers.put({ list: 'devices', entry: { ...lenas, user: to } });
  return { ...h, repo, numbers, calls, net, run, give };
}

/** Two linked PCs; `b`'s row on `a` names `owner`. `a` runs `own` for its person's PCs only and `company` for both CEOs'. */
async function linked(owner: number) {
  const { low: a, high: b } = await linkedPair();
  const [selfRow, otherRow] = [a.mesh.self(), a.mesh.list().find((one) => one.id === idOf(b))!] as unknown as Array<{ id: string; publicKey: string }>;
  const numbers = createNumbers({ db: a.db, clock: a.clock, bus: { emit: () => undefined, on: () => () => undefined } as never, stampIds: true });
  const theirs = entry(2, owner, otherRow.id, otherRow.publicKey);
  numbers.join({ users: TWO_CEOS, devices: [entry(1, STAN, selfRow.id, selfRow.publicKey), theirs] }, { user: STAN, device: 1 });
  whose(a.db, { [otherRow.id]: owner });
  a.mesh.register('test.own', async () => 'own');
  a.mesh.register('test.company', async () => 'company', ['ceo', 'coceo', 'employer'] as never);
  return { give: (to: number) => numbers.put({ list: 'devices', entry: { ...theirs, user: to } }), ask: (method: string) => b.mesh.call(idOf(a), method, {}) };
}

test('over the mesh: a method is closed to another CEO\'s PC until it names it, and the refusal is true for a CEO', async () => {
  const { ask } = await linked(LENA);
  assert.equal(await ask('test.company'), 'company');
  await assert.rejects(ask('test.own'), (error: unknown) => code('forbidden')(error) && /belongs to another CEO/.test((error as Error).message) && !/employee/i.test((error as Error).message));
});

test('over the mesh: a corrected row counts with the next call, both ways, on the same link', async () => {
  const { ask, give } = await linked(STAN);
  assert.equal(await ask('test.own'), 'own');
  give(LENA);
  await assert.rejects(ask('test.own'), code('forbidden'));
  assert.equal(await ask('test.company'), 'company');
  give(STAN);
  assert.equal(await ask('test.own'), 'own');
});

test('commands, files, screen and security answers keep to the person\'s own PCs', () => {
  const d = desk();
  const kinds = new Map<string, readonly string[] | undefined>();
  registerDeviceHandlers({ register: (method: string, _handler: PeerHandler, named?: readonly string[]) => { kinds.set(method, named); } } as never, { services: () => d.services as never, computer: {} as never });
  for (const method of ['tools.call', 'files.put', 'computer.preview', 'security.answer']) {
    assert.ok(kinds.has(method), method);
    assert.ok(!(kinds.get(method) ?? []).includes('coceo'), method);
  }
});

test('updates: another CEO\'s PC neither updates this one nor is updated from here; with one CEO as before', async () => {
  const d = desk();
  let pressed = 0;
  d.services.host = { update: async () => { pressed++; return { ok: true }; } } as never;
  for (const from of ['lena_pc', 'nobodys_pc', 'max_pc']) await assert.rejects(serveUpdate(d.services as never, from), code('forbidden'), from);
  assert.equal(pressed, 0);
  await assert.rejects(updateOn(d.services as never, 'lena_pc'), code('not_found'));
  assert.equal(d.calls.length, 0);
  await serveUpdate(d.services as never, 'stan_two');
  assert.equal(pressed, 1);
  await updateOn(d.services as never, 'stan_two');
  assert.deepEqual(d.calls.map((call) => call.to), ['stan_two']);
  const one = desk(ONE_CEO);
  one.services.host = d.services.host;
  await serveUpdate(one.services as never, 'nobodys_pc');
  assert.equal(pressed, 2, 'one CEO: every linked PC of the company is theirs');
});

test('the file tab: another CEO\'s PC reads only what is shared with its person', async () => {
  const d = desk();
  const read: string[] = [];
  const paths = new RemotePaths(d.services as never, {} as never, { read: async (params: { path: string }) => { read.push(params.path); return { text: 'x' }; }, write: async () => ({}), list: async () => ({ entries: [] }) } as never);
  for (const op of ['read', 'write', 'list', 'root']) await assert.rejects(paths.serve({ op, path: 'C:\\notes\\a.md', by: { person: true } }, 'lena_pc'), code('forbidden'), op);
  assert.deepEqual(read, []);
  await paths.serve({ op: 'read', path: 'C:\\notes\\a.md', by: { person: true } }, 'stan_two');
  assert.equal(read.length, 1);
});

test('a Stop from another CEO\'s PC counts only in a chat its person reads', async () => {
  const d = desk();
  const stopped: string[] = [];
  const live = new LiveSync(d.services as never, chatLiveOf(d.bus)!, async (id) => { stopped.push(id); return 'stopped'; }, 0);
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const company = d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' });
  const direct = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' });
  d.run('run_company', company.id);
  d.run('run_direct', direct.id);
  d.run('run_alone');
  for (const id of ['run_direct', 'run_alone', 'run_nobody']) await assert.rejects(live.cancel({ runId: id }, 'lena_pc'), code('forbidden'), id);
  await assert.rejects(live.cancel({ runId: 'run_company' }, 'nobodys_pc'), code('forbidden'), 'a PC whose user is not known');
  await assert.rejects(live.cancel({ runId: 'run_company' }, 'max_pc'), code('forbidden'), 'a member\'s PC');
  assert.deepEqual(stopped, []);
  assert.deepEqual(await live.cancel({ runId: 'run_company' }, 'lena_pc'), { ok: true });
  assert.deepEqual(await live.cancel({ runId: 'run_direct' }, 'stan_two'), { ok: true });
  assert.deepEqual(stopped, ['run_company', 'run_direct']);
});

test('live runs go to another CEO\'s PC only for chats its person reads, tab positions only to the person\'s own PCs', () => {
  const d = desk();
  const real = new LiveSync(d.services as never, chatLiveOf(d.bus)!, async () => undefined, 0);
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const company = d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' });
  const direct = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' });
  d.run('run_company', company.id);
  d.run('run_direct', direct.id);
  const notices = new FeedNotices({ s: d.services, agrees: () => true, peer: () => ({ device: { kind: 'pc' } }) } as never, 0);
  let send: (runs: unknown[]) => boolean = () => false;
  notices.attachLive({ attach: (fn: typeof send) => { send = fn; return () => undefined; }, shows: (id: string, peer: string) => real.shows(id, peer), refresh: () => undefined } as never);
  notices.online('stan_two');
  notices.online('lena_pc');
  send([{ runId: 'run_company' }, { runId: 'run_direct' }]);
  const told = (to: string) => d.calls.filter((call) => call.to === to).flatMap((call) => ((call.params.runs ?? []) as Array<{ runId: string }>).map((run) => run.runId));
  assert.deepEqual([told('stan_two'), told('lena_pc')], [['run_company', 'run_direct'], ['run_company']]);
  d.calls.length = 0;
  (notices as unknown as { broadcast(notice: unknown): boolean }).broadcast({ position: { tab: 'web-1' } });
  assert.deepEqual(d.calls.map((call) => call.to), ['stan_two']);
});

test('a security request is answered only from the person\'s own PCs, and one of another CEO stays with them', async () => {
  const d = desk();
  const given: string[] = [];
  d.services.security = { answer: (id: string) => { given.push(id); } } as never;
  for (const from of ['lena_pc', 'nobodys_pc', 'max_pc']) await assert.rejects(serveAnswer(d.services as never, { id: 'apr_1', answer: 'once' }, from), code('forbidden'), from);
  assert.deepEqual(given, []);
  await serveAnswer(d.services as never, { id: 'apr_1', answer: 'once' }, 'stan_two');
  assert.deepEqual(given, ['apr_1']);
  d.services.log = silentLog as never;
  d.net.reply = () => { throw Object.assign(new Error('not held'), { code: 'not_found' }); };
  assert.equal(relayAnswer(d.services as never, 'apr_2', 'once', () => assert.fail('another CEO\'s PC may still hold it')), 'sent');
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(d.calls.map((call) => call.to), ['stan_two'], 'only my own PC is asked');
  d.db.run('DELETE FROM devices WHERE id IN (?, ?)', ['stan_two', 'nobodys_pc']);
  assert.equal(relayAnswer(d.services as never, 'apr_3', 'once', () => assert.fail('not gone')), 'theirs');
});

test('the browser pane: another CEO\'s PC speaks for its own person, reaches what is shared with them, and is no PC of mine', async () => {
  const d = desk();
  assert.equal(callerPerson(d.services as never, 'stan_two'), 'human');
  assert.equal(callerPerson(d.services as never, 'lena_pc'), 'per_lena');
  assert.equal(callerPerson(d.services as never, 'lena_pc', 'per_max'), 'per_lena', 'the name it passes on does not count');
  assert.equal(callerPerson(d.services as never, 'nobodys_pc'), undefined);
  assert.deepEqual(pcsOf(d.services as never, 'human').map((pc) => pc.id).sort(), ['stan_pc', 'stan_two']);
  assert.deepEqual(pcsOf(d.services as never, 'per_lena').map((pc) => pc.id), ['lena_pc']);
  const handlers = new Map<string, PeerHandler>();
  const navs: unknown[] = [];
  d.services.host = { sideView: { nav: async (args: unknown) => { navs.push(args); return { ok: true }; } } } as never;
  registerSideView({ register: (method: string, handler: PeerHandler) => { handlers.set(method, handler); } } as never, () => d.services as never);
  const nav = (from: string) => handlers.get('side.nav')!({ tab: 'web-1111', action: 'reload' }, from, signal);
  await assert.rejects(nav('lena_pc'), code('forbidden'));
  await assert.rejects(handlers.get('side.open')!({ url: 'https://example.com/' }, 'lena_pc', signal), code('forbidden'));
  await nav('stan_two');
  assert.equal(navs.length, 1);
  addShare(d.services as never, 'web-1111', ['per_lena']);
  await nav('lena_pc');
  assert.equal(navs.length, 2);
});

test('the file a closed PC waits with names only the person\'s own devices, and only their PCs hold pages of theirs', () => {
  const s = (users: UserEntry[]) => {
    const d = desk(users);
    d.services.settings = { get: () => ({ devices: { relay: 'wss://relay.example.com' } }) } as never;
    return d.services;
  };
  const pins = (users: UserEntry[]) => currentWakeFile(s(users))!.pins.map((pin) => pin.fp).sort();
  assert.deepEqual(pins(TWO_CEOS), ['fp_stan_two']);
  assert.deepEqual(pins(ONE_CEO), ['fp_lena_pc', 'fp_nobodys_pc', 'fp_stan_two'], 'one CEO: every linked PC of the company is theirs');
  assert.deepEqual(['stan_pc', 'stan_two', 'lena_pc', 'nobodys_pc', 'max_pc'].filter((id) => minePc(s(TWO_CEOS), id)), ['stan_pc', 'stan_two']);
});
