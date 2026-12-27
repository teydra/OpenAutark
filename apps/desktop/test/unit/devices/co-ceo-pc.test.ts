// A PC of another CEO of the company, linked with this one: it works with the company's data and turns, and has no part in
// what is this PC's own person's – files, commands, screen, browser, updates, security answers, tab positions. With one
// CEO every linked PC of the company is theirs, as ever; whose a PC is, is read from its row at every call.
// Owns: these assertions, over the real mesh and the real numbers island. Never: a member's PC (their own tests).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { servePeer, takesPart } from '../../../src/runtime/calls/call-peer.ts';
import { deviceNote, recordingNote } from '../../../src/runtime/calls/call-row.ts';
import { callRecord, type CallJoin } from '../../../src/shared/model/call.ts';
import { record } from './sync-net.ts';
import { idOf, linkedPair, settle } from './mesh-nodes.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { PeerHandler } from '../../../src/runtime/devices/rpc-peer.ts';
import { registerDeviceHandlers } from '../../../src/runtime/devices/tools.ts';
import { registerSideView } from '../../../src/runtime/devices/side-view.ts';
import { RemotePaths } from '../../../src/runtime/devices/sync/paths.ts';
import { LiveSync } from '../../../src/runtime/devices/sync/live.ts';
import { CHANGED_METHOD, FeedNotices } from '../../../src/runtime/devices/sync/notices.ts';
import { tabPositions } from '../../../src/runtime/devices/sync/positions.ts';
import { DeviceSync } from '../../../src/runtime/devices/sync/pull.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { rowKinds } from '../../../src/runtime/devices/sync/kinds/rows.ts';
import { serveUpdate, updateOn } from '../../../src/runtime/devices/sync/update.ts';
import { chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { currentWakeFile } from '../../../src/runtime/devices/wake-keeper.ts';
import { leaveHere, serveHandover } from '../../../src/runtime/agents/move.ts';
import { saveRepairNotes } from '../../../src/runtime/agents/turn-finish.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { relayAnswer, serveAnswer } from '../../../src/runtime/security/answer-relay.ts';
import { openApprovalTodo } from '../../../src/runtime/tasks/approval-todo.ts';
import { register as registerTasks } from '../../../src/runtime/rpc/handlers/tasks.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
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

/** Stan's PC, linked with his second PC, Lena's, a member's, and one whose row names no user. `[me, other]`: the two CEOs the other way round. */
function desk(users = TWO_CEOS, [me, other] = [STAN, LENA]) {
  const h = harness();
  const repo = new DevicesRepo(h.db);
  repo.upsert(record('stan_pc', { self: true }));
  for (const id of ['stan_two', 'lena_pc', 'nobodys_pc']) repo.upsert(record(id));
  repo.upsert(record('max_pc', { personId: 'per_max' }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  const lenas = entry(3, other, 'lena_pc');
  numbers.join({ users, devices: [entry(1, me, 'stan_pc'), entry(2, me, 'stan_two'), lenas, entry(4, MAX, 'max_pc')] }, { user: me, device: 1 });
  whose(h.db, { stan_two: me, lena_pc: other, max_pc: MAX, nobodys_pc: null });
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
  const numbers = createNumbers({ db: a.db, clock: a.clock, bus: a.bus, stampIds: true });
  const theirs = entry(2, owner, otherRow.id, otherRow.publicKey);
  numbers.join({ users: TWO_CEOS, devices: [entry(1, STAN, selfRow.id, selfRow.publicKey), theirs] }, { user: STAN, device: 1 });
  whose(a.db, { [otherRow.id]: owner });
  a.mesh.register('test.own', async () => 'own');
  a.mesh.register('test.company', async () => 'company', ['ceo', 'coceo', 'employer'] as never);
  return { a, b, give: (to: number) => numbers.put({ list: 'devices', entry: { ...theirs, user: to } }), ask: (method: string) => b.mesh.call(idOf(a), method, {}) };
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

test('over the mesh: whose a PC is counts when the method runs, not when it was asked for', async () => {
  const { a, ask, give } = await linked(STAN);
  let asked: () => void = () => undefined;
  let go: () => void = () => undefined;
  const waiting = new Promise<void>((resolve) => { asked = resolve; });
  a.mesh.agreeFirst(() => { asked(); return new Promise((resolve) => { go = resolve; }); });
  const own = ask('test.own');
  await waiting;
  give(LENA);
  go();
  await assert.rejects(own, code('forbidden'));
});

test('over the mesh: how a PC is woken is told only to its person\'s own PCs', async () => {
  for (const [owner, told] of [[LENA, false], [STAN, true]] as const) {
    const { a, b, ask } = await linked(owner);
    a.mesh.updateSelf({ caps: { os: 'win32', wakeKey: 'wake_pub', macs: ['a4:bb:6d:01:02:03'] } });
    await settle();
    const seen = [b.mesh.list().find((device) => device.id === idOf(a))!.caps, await ask('device.caps') as Record<string, unknown>];
    for (const caps of seen) assert.deepEqual([caps.os, 'wakeKey' in caps, 'macs' in caps], ['win32', told, told]);
  }
});

test('over the mesh: a PC that becomes the person\'s own on the link that is there is told at once how this one is woken', async () => {
  const { a, b, give } = await linked(LENA);
  a.mesh.updateSelf({ caps: { os: 'win32', wakeKey: 'wake_pub', macs: ['a4:bb:6d:01:02:03'] } });
  await settle();
  const seen = () => 'wakeKey' in b.mesh.list().find((device) => device.id === idOf(a))!.caps;
  assert.equal(seen(), false);
  give(STAN);
  await settle();
  assert.equal(seen(), true);
});

test('over the mesh: another CEO\'s PC is neither asked about nor started from here, also where its key is still known', async () => {
  for (const owner of [LENA, STAN]) {
    const { a, b } = await linked(owner);
    b.mesh.updateSelf({ caps: { os: 'win32', wakeKey: 'wake_pub' } });
    await settle();
    assert.equal(a.mesh.list().find((device) => device.id === idOf(b))!.caps.wakeKey, 'wake_pub', 'the key is known here');
    let looked = 0;
    a.mesh.setWaker({ find: async () => { looked++; return []; }, request: async () => ({ ok: true }) });
    if (owner === STAN) assert.equal(await a.mesh.waiting(idOf(b)), false, 'my own PC: asked, and nothing waits there');
    else for (const ask of [() => a.mesh.waiting(idOf(b)), () => a.mesh.wake(idOf(b))]) await assert.rejects(ask(), code('not_found'));
    assert.equal(looked, owner === STAN ? 1 : 0, 'the meeting server is asked only about my own PC');
  }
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
  const paths = new RemotePaths(d.services as never, {} as never, { read: async (params: { path: string }) => { read.push(params.path); return { text: 'x' }; }, piece: async () => ({}), write: async () => ({}), list: async () => ({ entries: [] }) } as never);
  for (const op of ['read', 'piece', 'write', 'list', 'root']) await assert.rejects(paths.serve({ op, path: 'C:\\notes\\a.md', by: { person: true } }, 'lena_pc'), code('forbidden'), op);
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

/** Stan's PC linked with every other one: `now` says what runs on it, `told` what a PC heard of that. */
function liveDesk() {
  const d = desk();
  let runs: AgentActivity[] = [];
  let changed = () => {};
  const live = new LiveSync(d.services as never, { snapshot: () => runs, all: () => runs, of: () => [], setRemote: () => {}, onChange: (listener: () => void) => { changed = listener; return () => {}; } } as never, async () => undefined, 0);
  const notices = new FeedNotices({ s: d.services, agrees: () => true, peer: () => ({ device: { kind: 'pc' } }) } as never, 0);
  notices.attachLive(live);
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const company = d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' });
  const direct = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' });
  d.run('run_company', company.id);
  d.run('run_direct', direct.id);
  for (const id of ['stan_two', 'lena_pc', 'nobodys_pc', 'max_pc']) notices.online(id);
  return {
    ...d, live, notices, company, direct,
    now: (...active: AgentActivity[]) => { runs = active; changed(); },
    told: (to: string) => d.calls.filter((call) => call.to === to && call.method === CHANGED_METHOD).map((call) => call.params),
  };
}
const working = (runId: string, chats: string[], step?: string): AgentActivity => ({ agentId: 'ag_tom', runId, startedAt: 1, note: '', chats, ...(step ? { step } : {}) });

test('live runs go to another CEO\'s PC only for chats its person reads, tab positions only to the person\'s own PCs', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const d = liveDesk();
  d.now(working('run_company', [d.company.id, d.direct.id]), working('run_direct', [d.direct.id]));
  t.mock.timers.tick(1);
  assert.deepEqual(d.told('stan_two'), [{ runs: [working('run_company', [d.company.id, d.direct.id]), working('run_direct', [d.direct.id])] }]);
  assert.deepEqual(d.told('lena_pc'), [{ runs: [working('run_company', [d.company.id])] }], 'of the chats a run works for, those its person reads');
  for (const other of ['nobodys_pc', 'max_pc']) assert.ok(!d.calls.some((call) => call.to === other), other);
  d.calls.length = 0;
  d.notices.attach();
  tabPositions(d.services as never).send!({ tab: 'web-1' } as never);
  assert.deepEqual(d.calls.map((call) => call.to), ['stan_two']);
});

test('another CEO\'s own chat with an agent that runs here is theirs: its work, its Stop, its calls – and the first CEO\'s own chat stays his', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const d = liveDesk();
  const hers = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' });
  const mark = (owner: string) => d.db.run(`UPDATE conversations SET settings = json_set(settings, '$.ownOf', ?) WHERE id = ?`, [owner, hers.id]);
  d.run('run_hers', hers.id);
  mark('human');
  assert.equal(takesPart(d.services, hers.id, 'lena_pc'), false, 'the row says only "human": without her name it is his');
  await assert.rejects(d.live.cancel({ runId: 'run_hers' }, 'lena_pc'), code('forbidden'));
  mark('per_lena');
  assert.equal(takesPart(d.services, hers.id, 'lena_pc'), true);
  await d.live.cancel({ runId: 'run_hers' }, 'lena_pc');
  d.now(working('run_hers', [hers.id, d.direct.id]), working('run_direct', [d.direct.id]));
  t.mock.timers.tick(1);
  assert.deepEqual(d.told('lena_pc'), [{ runs: [working('run_hers', [hers.id])] }]);
});

test('another CEO\'s PC never hears of work in a chat its person cannot read: no start, step, end or sign of life', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  for (const look of [true, false, undefined]) { // somebody looks there, nobody does, an older version that never asks
    const d = liveDesk();
    const hidden = (step?: string) => working('run_direct', [d.direct.id], step);
    const answers = look === undefined ? [] : [d.live.follow({ look }, 'lena_pc')];
    const steps: AgentActivity[][] = [[hidden()], [hidden('Reading')], [hidden('Writing')], []];
    for (const active of steps) { d.now(...active); t.mock.timers.tick(6_000); }
    assert.deepEqual(d.told('lena_pc'), [], `${look}: not even that something runs`);

    d.now(hidden(), working('run_company', [d.company.id, d.direct.id]));
    if (look !== undefined) answers.push(d.live.follow({ look }, 'lena_pc'));
    t.mock.timers.tick(6_000);
    d.now(hidden('Reading'), working('run_company', [d.company.id, d.direct.id], 'Drafting'));
    t.mock.timers.tick(6_000);
    d.now(working('run_company', [d.company.id, d.direct.id], 'Drafting'));
    t.mock.timers.tick(6_000);
    d.db.run('UPDATE runs SET conversation_id = ? WHERE id = ?', [d.direct.id, 'run_company']); // now it works where she cannot read
    d.now(working('run_company', [d.direct.id], 'Payroll'));
    t.mock.timers.tick(6_000);
    const heard = d.told('lena_pc');
    assert.ok(heard.length > 0);
    assert.doesNotMatch(JSON.stringify([answers, heard]), new RegExp(`run_direct|Payroll|"${d.direct.id}"`), `${look}`);
    const last = heard.at(-1)!;
    assert.deepEqual(look === undefined ? last.runs : (last.live as { ended?: string[] }).ended, look === undefined ? [] : ['run_company'], 'a run that leaves her view has ended there');
    const count = heard.length;
    t.mock.timers.tick(20_000);
    assert.equal(d.told('lena_pc').length, count, 'and no sign of life for it');
  }
});

test('an agent\'s hand-over goes to the PC it runs on now, and nothing of it is used up before', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [home, others] of [['stan_two', ['lena_pc', 'max_pc', 'nobodys_pc']], ['lena_pc', ['stan_two', 'max_pc']], ['max_pc', ['lena_pc', 'stan_two']]] as const) {
    const d = desk();
    d.org.add(agent('ag_tom', 'Tom', { deviceId: home }));
    saveRepairNotes(d.services, 'ag_tom', 'main', ['A block was not posted.']);
    const ask = async (from: string) => {
      const answer = serveHandover(d.services as never, { agentId: 'ag_tom' }, from);
      await new Promise((resolve) => { setImmediate(resolve); });
      t.mock.timers.tick(60_000); // as long as it waits for a row that says so
      return answer;
    };
    for (const other of others) assert.deepEqual(await ask(other), { ok: false }, `${other} asks for an agent on ${home}`);
    assert.deepEqual(await ask(home), { ok: true, reads: [], notes: ['A block was not posted.'] }, home);
  }
});

test('a hand-over asked for before the row is here waits for the row that names the asking PC', async () => {
  const d = desk();
  const moved = (deviceId: string) => d.bus.emit('agent.upserted', d.org.add(agent('ag_tom', 'Tom', { deviceId })));
  moved('lena_pc');
  saveRepairNotes(d.services, 'ag_tom', 'main', ['A block was not posted.']);
  const early = serveHandover(d.services as never, { agentId: 'ag_tom' }, 'stan_two');
  moved('stan_two');
  assert.deepEqual(await early, { ok: true, reads: [], notes: ['A block was not posted.'] });
});

test('a hand-over the asker no longer waits for uses nothing up: the next one brings it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const d = desk();
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await new Promise((resolve) => { setImmediate(resolve); }); };
  const moved = (deviceId: string) => d.bus.emit('agent.upserted', d.org.add(agent('ag_tom', 'Tom', { deviceId })));
  moved('lena_pc');
  saveRepairNotes(d.services, 'ag_tom', 'main', ['A block was not posted.']);
  d.services.dispatcher = { leave: () => new Promise(() => undefined), changed: () => undefined } as never;
  let answer: unknown;
  void serveHandover(d.services as never, { agentId: 'ag_tom' }, 'stan_two').then((said) => { answer = said; });
  await pass(35_000);
  void leaveHere(d.services as never, 'ag_tom', 'stan_two'); // the row came late, and the stopped work takes its whole time
  moved('stan_two');
  await pass(20_000);
  assert.deepEqual(answer, { ok: false }, 'answered while the asker still listens');
  await pass(40_000);
  const gone = new AbortController();
  gone.abort();
  assert.deepEqual(await serveHandover(d.services as never, { agentId: 'ag_tom' }, 'stan_two', gone.signal), { ok: false });
  d.services.devices.online = () => false;
  assert.deepEqual(await serveHandover(d.services as never, { agentId: 'ag_tom' }, 'stan_two'), { ok: false });
  d.services.devices.online = () => true;
  assert.deepEqual(await serveHandover(d.services as never, { agentId: 'ag_tom' }, 'stan_two'), { ok: true, reads: [], notes: ['A block was not posted.'] });
});

test('a security request is answered only from the person\'s own PCs, and one of another CEO stays with them', async () => {
  const d = desk();
  const given: string[] = [];
  d.services.security = { answer: (id: string) => { given.push(id); } } as never;
  for (const from of ['lena_pc', 'nobodys_pc', 'max_pc']) await assert.rejects(serveAnswer(d.services as never, { id: 'apr_1', answer: 'once' }, from), code('forbidden'), from);
  assert.deepEqual(given, []);
  await serveAnswer(d.services as never, { id: 'apr_1', answer: 'once' }, 'stan_two');
  assert.deepEqual(given, ['apr_1']);
  const asked = heldElsewhere(d);
  d.net.reply = notHeld;
  await assert.rejects(asked.tap(), THEIRS);
  assert.equal(asked.todo().status, 'open');
  assert.deepEqual(d.calls.map((call) => call.to), ['stan_two'], 'only my own PC is asked');
  d.db.run('DELETE FROM devices WHERE id IN (?, ?)', ['stan_two', 'nobodys_pc']);
  assert.equal(relayAnswer(d.services as never, 'apr_3', 'once', () => assert.fail('not gone')), 'theirs');
});

const notHeld = () => { throw new WorkforceError('not_found', 'Not held here.'); };
const NOT_REACHED = (error: unknown) => code('unavailable')(error) && /this request waits until it is back/.test((error as Error).message);
const THEIRS = (error: unknown) => code('forbidden')(error) && /None of your PCs is waiting .* only that CEO can answer/.test((error as Error).message);

/** The to-do of a request that another PC holds, and the person's taps on it as the app sends them. */
function heldElsewhere(d: ReturnType<typeof desk>) {
  d.services.log = silentLog as never;
  d.services.security = { answer: notHeld } as never;
  const id = openApprovalTodo(d.services as never, { id: 'apr_2', agentId: 'ag_tom', agentName: 'Tom', at: 1, capability: 'commands', summary: 'Run: npm install', sentence: 'Tom wants to run a command.', detail: 'npm install' })!;
  const table = new HandlerTable();
  registerTasks(table);
  const ctx = { scope: { kind: 'owner', person: true }, services: d.services } as never;
  const send = async (method: string, params: object) => await table.get(method)!.handler({ id, ...params } as never, ctx) as { status: string };
  return { todo: () => d.tasks.get(id)!, tap: (choice = 'once') => send('tasks.finish', { answer: { choice } }), no: () => send('todos.decline', {}) };
}

/** Stan with three PCs of his own; `coCeo`: Lena's is linked too. */
function threeOwn(coCeo: boolean) {
  const d = desk();
  d.repo.upsert(record('stan_home'));
  d.numbers.put({ list: 'devices', entry: entry(5, STAN, 'stan_home') });
  whose(d.db, { stan_home: STAN });
  d.db.run('DELETE FROM devices WHERE id = ?', ['nobodys_pc']);
  if (!coCeo) d.db.run('DELETE FROM devices WHERE id = ?', ['lena_pc']);
  const off = new Set<string>();
  d.services.devices.online = (id: string) => !off.has(id);
  return { ...d, off };
}

test('a security answer waits for the PC that asked: with one of the person\'s PCs out of reach the to-do stays open and says so', async () => {
  for (const coCeo of [false, true]) {
    const d = threeOwn(coCeo);
    const asked = heldElsewhere(d);
    d.off.add('stan_home'); // it holds the request
    d.net.reply = notHeld;
    await assert.rejects(asked.tap(), NOT_REACHED, `another CEO: ${coCeo}`);
    await assert.rejects(asked.no(), NOT_REACHED);
    assert.equal(asked.todo().status, 'open');
    d.off.clear();
    d.net.reply = (to) => (to === 'stan_home' ? { ok: true } : notHeld());
    d.calls.length = 0;
    assert.equal((await asked.tap()).status, 'open', 'the PC that asked closes it');
    assert.deepEqual(d.calls.map((call) => [call.to, call.params.answer]).sort(), [['stan_home', 'once'], ['stan_two', 'once']]);
  }
});

test('a security answer no PC of the person holds: dropped when all were reached, theirs while another CEO\'s PC is linked', async () => {
  const alone = threeOwn(false);
  const gone = heldElsewhere(alone);
  alone.net.reply = notHeld;
  assert.equal((await gone.tap()).status, 'dropped');
  assert.equal(gone.todo().result?.summary, 'No longer waiting');
  const both = threeOwn(true);
  const theirs = heldElsewhere(both);
  both.net.reply = notHeld;
  await assert.rejects(theirs.tap(), THEIRS);
  assert.equal(theirs.todo().status, 'open');
});

test('a security answer a PC did not confirm in time leaves the to-do open, and can be given again', async () => {
  const d = threeOwn(false);
  const asked = heldElsewhere(d);
  d.net.reply = (to) => { if (to === 'stan_home') throw new WorkforceError('timeout', 'The linked device did not answer in time.'); return notHeld(); };
  await assert.rejects(asked.tap(), NOT_REACHED);
  assert.equal(asked.todo().status, 'open');
  d.net.reply = (to) => (to === 'stan_home' ? { ok: true } : notHeld());
  assert.equal((await asked.tap()).status, 'open');
  assert.equal(d.calls.length, 4);
});

test('a security answer is given once: a second one is not sent while the first is on its way or once it was applied', async () => {
  const d = threeOwn(false);
  const asked = heldElsewhere(d);
  let apply: (reply: unknown) => void = () => undefined;
  d.net.reply = (to) => (to === 'stan_home' ? new Promise((resolve) => { apply = resolve; }) : notHeld());
  const taps = [asked.tap(), asked.tap('decline')];
  await new Promise((resolve) => setTimeout(resolve, 10));
  apply({ ok: true });
  await Promise.all(taps);
  await asked.no();
  assert.deepEqual(d.calls.map((call) => call.params.answer), ['once', 'once'], 'one answer, to both PCs');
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

/** A call this PC holds in a chat of `d`, and what another PC tells it: by the mesh (`note`, `signal`) or as a synced message (`synced`). */
function call(d: ReturnType<typeof desk>, chat: string) {
  const core = new DeviceSync(d.services, d.numbers, [...numberKinds(d.services, d.numbers), ...rowKinds(d.services)], { pokeMs: 0 });
  let lines = 0;
  /** What a device says of the call, as the line its PC sends; each is made a second after the one before. `left` is a hang-up, with `hungUp: false` a lost link. */
  const line = (device: CallJoin, more: { left?: boolean; hungUp?: boolean; recording?: { id: string; startedAt?: number } } = {}, id = `2.3.${++lines}`) => {
    const left = Boolean(more.left), at = d.clock.now() + lines * 1000;
    const note = more.recording ? recordingNote(chat, open, device, more.recording) : deviceNote(chat, open, device, left, more.hungUp ?? left);
    const like = d.db.get<Record<string, unknown>>('SELECT * FROM messages WHERE id = ?', [row])!;
    return { k: 'messages', id, l: 5, at, by: device.pc!, s: { ...like, id, author_id: note.authorId, author_kind: note.authorKind, kind: note.kind, body: note.body, silent: 1, meta: JSON.stringify(note.meta), created_at: at } };
  };
  /** The sync takes these lines from the linked PC `from` in one answer: stored whatever they do to the call. */
  const take = async (from: string, ...wires: Array<ReturnType<typeof line>>): Promise<void> => {
    assert.deepEqual(await core.apply(wires, core.peer(from)!, false), []);
    for (const wire of wires) assert.equal(d.chats.message(wire.id)?.body, wire.s.body, 'the line is stored');
  };
  Object.assign(d.services, { settings: { get: () => ({ profile: { name: 'Ava' } }) } });
  const s = d.services as unknown as Parameters<typeof servePeer>[0];
  let log = new CallLog(() => s);
  const id = log.start(chat, { key: 'pc', name: 'office', signs: true }), open = id;
  const row = d.chats.messages(chat, { limit: 50 }).find((message) => callRecord(message)?.id === id)!.id;
  const signals: unknown[] = [];
  d.bus.on('calls.signal', (event) => signals.push(event));
  const leg = (pc: string, key = 'pc'): CallJoin => ({ participant: `device:${key}`, name: pc, pc });
  const me = { key: 'pc', name: 'office', signs: true, personId: 'user:1' } as const;
  return {
    /** The call runs on the person's second PC now; `back`: this PC takes it again. */
    away: () => { log.stop(); writeCallRow(s, row, (record) => ({ ...record, pc: 'stan_two', participant: 'device:pc', personId: me.personId })); },
    back: () => { log = new CallLog(() => s); assert.equal(log.attach(chat, id, me, { handoff: true }).kind, 'take'); },
    /** Another PC holds the call from now on, and nobody of this one is in it. */
    heldBy: (pc: string) => { log.stop(); writeCallRow(s, row, (record) => ({ ...record, pc, participant: 'device:pc', name: pc, personId: undefined, signs: undefined })); },
    rewrite: (change: Parameters<typeof writeCallRow>[2]) => writeCallRow(s, row, change),
    log, id, signals, leg, core,
    now: () => log.record(chat, id)!,
    legs: () => (log.record(chat, id)!.joined ?? []).map((one) => `${one.pc}/${one.participant}`),
    put: (joined: CallJoin[]) => writeCallRow(s, row, (record) => ({ ...record, joined })),
    note: (from: string, more: Record<string, unknown> = {}) => servePeer(s, { op: 'note', conversationId: chat, callId: id, device: leg(from), left: false, ...more }, from, { live: () => true }),
    line, take,
    synced: (device: CallJoin, left = false, from = device.pc!) => take(from, { ...line(device, { left }, `msg_${id}_${++lines}`), by: from }),
    signal: (from: string) => servePeer(s, { op: 'signal', conversationId: chat, callId: id, from: `${from}/device:pc`, to: 'stan_pc/device:pc', data: { op: 'hello' } }, from, { live: () => true }),
  };
}

test('a call: another CEO\'s PC takes part in a chat its person reads and in a meeting room, in no other', async () => {
  for (const [me, other] of [[STAN, LENA], [LENA, STAN]] as const) {
    const d = desk(TWO_CEOS, [me, other]);
    for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
    const chat = (agentIds: string[], more = {}) => d.chats.create({ agentIds, createdBy: 'human', title: 'Launch', ...more }).id;
    const own = call(d, chat(['ag_tom'], { title: '' }));
    for (const more of [{}, { left: true, hungUp: true }]) assert.throws(() => own.note('lena_pc', more), code('forbidden'));
    assert.throws(() => own.signal('lena_pc'), code('forbidden'));
    await own.synced(own.leg('lena_pc'));
    await own.synced(own.leg('lena_pc'), true);
    assert.deepEqual([own.legs(), own.now().endedAt, own.signals], [[], undefined, []], 'the call goes on as it was');
    own.note('stan_two');
    assert.deepEqual(own.legs(), ['stan_two/device:pc'], 'the person\'s own second PC');
    for (const [name, where] of [['a chat they read', chat(['ag_tom', 'ag_ada'])], ['a meeting room', chat(['ag_tom'], { settings: { room: true } })]] as const) {
      const open = call(d, where);
      open.note('lena_pc');
      assert.deepEqual(open.legs(), ['lena_pc/device:pc'], name);
      open.note('lena_pc', { left: true });
      assert.deepEqual([open.legs(), open.now().endedAt], [[], undefined], name);
      await open.synced(open.leg('lena_pc'));
      assert.deepEqual(open.legs(), ['lena_pc/device:pc'], `${name}, synced`);
    }
  }
});

/** A call in a meeting room on Stan's PC, which Lena's joins. */
function room() {
  const d = desk(TWO_CEOS);
  d.org.add(agent('ag_tom', 'ag_tom'));
  return call(d, d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Launch', settings: { room: true } }).id);
}
const IN = ['lena_pc/device:pc'];

test('a call note that came through another PC first counts once the PC it is from sends it too: join, recording and leave', async () => {
  const open = room();
  const leg = { ...open.leg('lena_pc'), signs: true as const };
  const recorded = () => open.now().recording?.id === 'rec_1';
  const [join, start, stop, leave] = [open.line(leg), open.line(leg, { recording: { id: 'rec_1', startedAt: 5 } }), open.line(leg, { recording: { id: 'rec_1' } }), open.line(leg, { left: true })];
  await open.take('stan_two', join);
  assert.deepEqual(open.legs(), [], 'nobody speaks for the other one');
  await open.take('stan_two', join);
  assert.deepEqual(open.legs(), [], 'nor twice');
  await open.take('lena_pc', join);
  assert.deepEqual(open.legs(), IN);
  await open.take('stan_two', start);
  assert.equal(recorded(), false);
  await open.take('lena_pc', start);
  assert.equal(recorded(), true);
  await open.take('stan_two', stop);
  await open.take('lena_pc', stop);
  assert.equal(recorded(), false);
  await open.take('stan_two', leave);
  assert.deepEqual(open.legs(), IN);
  await open.take('lena_pc', leave);
  assert.deepEqual([open.legs(), open.now().endedAt], [[], undefined]);
});

test('a call note counts once: a copy after it, by whichever PC, changes nothing any more', async () => {
  for (const first of [['lena_pc'], ['stan_two', 'lena_pc']]) {
    const open = room();
    const leg = open.leg('lena_pc');
    const [join, leave] = [open.line(leg), open.line(leg, { left: true })];
    for (const from of first) await open.take(from, join);
    for (const from of ['lena_pc', 'stan_two']) await open.take(from, join);
    assert.deepEqual(open.legs(), IN);
    for (const from of first) await open.take(from, leave);
    for (const from of ['lena_pc', 'stan_two']) await open.take(from, join);
    assert.deepEqual(open.legs(), [], 'who left does not join again by the old line');
    await open.take('lena_pc', open.line(leg));
    for (const from of ['lena_pc', 'stan_two']) await open.take(from, leave);
    assert.deepEqual(open.legs(), IN, 'who came back does not leave again by it');
  }
});

test('a late copy of a call note gives way to what its leg said since, and one answer is heard in its order', async () => {
  const late = room();
  const leg = late.leg('lena_pc');
  const [join, leave, back] = [late.line(leg), late.line(leg, { left: true }), late.line(leg)];
  await late.take('stan_two', join);
  await late.take('lena_pc', leave);
  await late.take('lena_pc', join);
  assert.deepEqual(late.legs(), [], 'the leave was made after that join');
  await late.take('lena_pc', back);
  assert.deepEqual(late.legs(), IN);
  const again = room();
  const [came, went, returned] = [again.line(leg), again.line(leg, { left: true }), again.line(leg)];
  await again.take('stan_two', came, went);
  await again.take('lena_pc', came, returned);
  await again.take('lena_pc', went);
  assert.deepEqual(again.legs(), IN, 'the leave was made before they came back');
  const once = room();
  const [one, two] = [once.line(leg), once.line(leg, { left: true })];
  await once.take('stan_two', one);
  await once.take('lena_pc', one, two);
  assert.deepEqual(once.legs(), [], 'a known join and a new leave in one answer');
});

test('a call note that came through another PC first counts as its own PC says it, also as a newer version of that line', async () => {
  for (const l of [4, 5, 6]) {
    const open = room();
    const join = open.line(open.leg('lena_pc'));
    const other = open.line(open.leg('stan_two', 'web:1'), {}, join.id);
    await open.take('stan_two', { ...other, by: 'lena_pc', s: { ...join.s, body: 'Someone joined the call', meta: null as unknown as string } });
    await open.core.apply([{ ...join, l }], open.core.peer('lena_pc')!, false);
    assert.deepEqual(open.legs(), IN, `version ${l}`);
  }
});

/** Ordinary messages of the chat, as the person's second PC sends them, made after the line before; `from`: how many went before. */
const messages = (open: ReturnType<typeof room>, count: number, from = 0) => Array.from({ length: count }, (_, i) => {
  const line = open.line(open.leg('stan_two'), {}, `1.2.${from + i + 1}`);
  return { ...line, s: { ...line.s, kind: 'text' as const, body: `Message ${from + i + 1}`, meta: null as unknown as string } };
});

test('a call note counts as its own PC says it while another PC\'s answer with it is still being taken: join and leave', async () => {
  for (const first of ['stan_two', 'lena_pc']) {
    const open = room();
    const leg = open.leg('lena_pc');
    const second = first === 'lena_pc' ? 'stan_two' : 'lena_pc';
    for (const [left, expected] of [[false, IN], [true, []]] as const) {
      const note = open.line(leg, { left });
      const long = open.take(first, note, ...messages(open, 30)); // its first line is written, its news come after the last one
      await open.take(second, note);
      if (second === 'lena_pc') assert.deepEqual(open.legs(), expected, `at once, left: ${left}`);
      await long;
      assert.deepEqual(open.legs(), expected, `${first} first, left: ${left}`);
    }
  }
});

test('a call note waits for the word of its own PC however much is written in between', async () => {
  const open = room();
  const leg = open.leg('lena_pc');
  for (const [i, [left, expected]] of ([[false, IN], [true, []]] as const).entries()) {
    const note = open.line(leg, { left });
    await open.take('stan_two', note, ...messages(open, 550, i * 550));
    await open.take('lena_pc', note);
    assert.deepEqual(open.legs(), expected, `left: ${left}`);
  }
});

test('a join that comes for the first time after the leave made later joins nobody; the next join does', async () => {
  const open = room();
  const leg = open.leg('lena_pc');
  const [join, leave, back] = [open.line(leg), open.line(leg, { left: true }), open.line(leg)];
  await open.take('lena_pc', leave);
  for (const from of ['lena_pc', 'stan_two', 'lena_pc']) await open.take(from, join);
  assert.deepEqual(open.legs(), []);
  await open.take('lena_pc', back);
  assert.deepEqual(open.legs(), IN);
});

test('a call that comes back to this PC stands as its row says: a note the chat held by then moves nobody, the next one does', async () => {
  const hers = (open: ReturnType<typeof room>) => open.legs().filter((leg) => leg === IN[0]);
  const again = async (open: ReturnType<typeof room>, note: ReturnType<typeof open.line>, expected: string[], what: string) => {
    for (const from of ['stan_two', 'lena_pc', 'stan_two']) await open.take(from, note);
    assert.deepEqual(hers(open), expected, what);
  };
  const open = room();
  const leg = open.leg('lena_pc');
  const join = open.line(leg);
  await open.take('lena_pc', join);
  assert.deepEqual(hers(open), IN);
  open.away();
  open.put([]);
  open.back();
  await again(open, join, [], 'counted here before; the PC that held the call since has her out, and no note says so');
  const next = open.line(leg), leave = open.line(leg, { left: true });
  await open.take('lena_pc', next);
  assert.deepEqual(hers(open), IN);
  await open.take('lena_pc', leave);
  assert.deepEqual(hers(open), []);
  open.away();
  open.put([leg]);
  open.back();
  await again(open, leave, IN, 'she took the call since and stayed in it: no note says so either');
  await open.take('lena_pc', open.line(leg, { left: true }));
  assert.deepEqual(hers(open), []);
  const past = [open.line(leg), open.line(leg, { left: true })];
  open.away();
  await open.take('stan_two', ...past);
  open.back();
  for (const note of past) await again(open, note, [], 'she came and left while the call was away');
  await open.take('lena_pc', open.line(leg));
  assert.deepEqual(hers(open), IN);
});

test('a call in a chat of two CEOs takes the other one\'s PC, and its signal once it is in', () => {
  const d = desk();
  d.org.add(agent('ag_tom', 'ag_tom'));
  const chat = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' }).id;
  d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_lena', 'human', 1)", [chat]);
  const c = call(d, chat);
  c.note('lena_pc');
  c.signal('lena_pc');
  assert.deepEqual([c.legs(), c.signals.length], [['lena_pc/device:pc'], 1]);
  assert.throws(() => c.note('nobodys_pc'), code('forbidden'));
});

test('a call in a chat of just the two CEOs takes the other one\'s PC, whoever holds it', () => {
  for (const [me, other] of [[STAN, LENA], [LENA, STAN]] as const) {
    const d = desk(TWO_CEOS, [me, other]);
    d.org.add(agent('ag_tom', 'ag_tom'));
    const chat = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' }).id;
    const only = (ref: string) => {
      d.db.run('DELETE FROM members WHERE conversation_id = ? AND member_id <> ?', [chat, 'human']);
      d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat, ref]);
    };
    only('per_max');
    const c = call(d, chat);
    assert.throws(() => c.note('lena_pc'), code('forbidden'), 'a chat of the first CEO, as this PC names its own person, with a member');
    only('per_lena');
    c.note('lena_pc');
    c.signal('lena_pc');
    assert.deepEqual([c.legs(), c.signals.length], [['lena_pc/device:pc'], 1]);
  }
});

test('a note that came by the sync moves a call only for a leg its sender speaks for', async () => {
  const at = (users: UserEntry[], sides: [number, number]) => {
    const d = desk(users, sides);
    for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
    const c = call(d, d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' }).id);
    c.put([c.leg('stan_two'), c.leg('lena_pc')]);
    return c;
  };
  const both = ['stan_two/device:pc', 'lena_pc/device:pc'];
  for (const sides of [[STAN, LENA], [LENA, STAN]] as Array<[number, number]>) {
    const c = at(TWO_CEOS, sides);
    await c.synced(c.leg('stan_two'), true, 'lena_pc');
    await c.synced(c.leg('stan_two', 'phone'), false, 'lena_pc');
    await c.synced({ participant: 'device:pc', name: 'x' }, false, 'lena_pc');
    await c.synced(c.leg('lena_pc'), true, 'stan_two');
    assert.deepEqual(c.legs(), both, 'about another person\'s device');
    await c.synced(c.leg('lena_pc'), true);
    await c.synced(c.leg('stan_two'), true);
    assert.deepEqual(c.legs(), [], 'each about its own');
    await c.synced({ ...c.leg('lena_pc'), personId: `user:${sides[0]}` });
    assert.equal(c.now().joined?.[0]?.personId, `user:${sides[1]}`, 'whose leg it is says the PC\'s own record');
  }
  const one = at(ONE_CEO, [STAN, STAN]);
  await one.synced(one.leg('lena_pc'), true, 'stan_two');
  await one.synced(one.leg('stan_two', 'phone'), false, 'lena_pc');
  assert.deepEqual(one.legs(), ['stan_two/device:pc', 'stan_two/device:phone'], 'the PCs of one person speak for each other');
});

test('an employee\'s join or leave told to the person\'s other PC, while the call moves here, counts here too', async () => {
  const d = desk();
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const chat = d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' }).id;
  for (const one of ['per_max', 'per_lena']) d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat, one]);
  const c = call(d, chat);
  const max = { ...c.leg('max_pc'), personId: `user:${LENA}` };
  await c.synced(max, false, 'lena_pc');
  assert.deepEqual(c.legs(), [], 'another CEO\'s PC speaks for no employee');
  await c.take('stan_two', { ...c.line(max, {}, '1.2.1'), by: 'stan_two' });
  assert.deepEqual(c.now().joined?.map((one) => [one.pc, one.personId]), [['max_pc', `user:${MAX}`]], 'whose leg it is says the PC\'s own record');
  await c.synced(max, true, 'lena_pc');
  assert.deepEqual(c.legs(), ['max_pc/device:pc']);
  await c.take('stan_two', { ...c.line(max, { left: true }, '1.2.2'), by: 'stan_two' });
  assert.deepEqual([c.legs(), c.now().endedAt], [[], undefined], 'he hung up, the call goes on');
});

test('a leave counts only for a leg that is in the call, an agent\'s picture among them', async () => {
  const d = desk();
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const c = call(d, d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' }).id);
  const picture = c.leg('lena_pc', 'picture-ag_tom');
  for (const leave of [() => c.note('lena_pc', { device: picture, left: true }), () => c.synced(picture, true)]) {
    c.put([c.leg('stan_two'), picture]);
    await leave();
    assert.deepEqual([c.legs(), c.now().endedAt], [['stan_two/device:pc'], undefined]);
  }
});

test('a hang-up that comes before its join ends that stay: the join told late by the person\'s other PC joins nobody', async () => {
  const d = desk();
  d.repo.upsert(record('lena_two'));
  d.numbers.put({ list: 'devices', entry: entry(5, LENA, 'lena_two') });
  whose(d.db, { lena_two: LENA });
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const chat = d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' }).id;
  const c = call(d, chat);
  const phone = (pc: string, stay: string): CallJoin => ({ ...c.leg(pc, 'dev_phone'), stay });
  await c.synced(phone('lena_two', 'stay_1'), true);
  assert.deepEqual([c.legs(), c.now().out, c.now().endedAt], [[], ['stay_1'], undefined], 'the hang-up ends its stay, not the call');
  await c.synced(phone('lena_pc', 'stay_1'));
  assert.deepEqual(c.legs(), [], 'its late join');
  d.chats.send(deviceNote(chat, c.id, phone('max_pc', 'stay_2'), true, true));
  await c.synced(phone('lena_pc', 'stay_2'));
  assert.deepEqual(c.legs(), ['lena_pc/device:dev_phone'], 'who takes no part in the chat ends no stay');
  await c.synced(phone('stan_two', 'stay_2'), true);
  assert.deepEqual([c.legs(), c.now().out], [['lena_pc/device:dev_phone'], ['stay_1']], 'nobody ends a stay that is another person\'s in the row');
});

/** A call in a chat of three people, in which Lena has a second PC. */
function threeIn() {
  const d = desk();
  d.repo.upsert(record('lena_two'));
  d.numbers.put({ list: 'devices', entry: entry(5, LENA, 'lena_two') });
  whose(d.db, { lena_two: LENA });
  for (const id of ['ag_tom', 'ag_ada']) d.org.add(agent(id, id));
  const chat = d.chats.create({ agentIds: ['ag_tom', 'ag_ada'], createdBy: 'human', title: 'Launch' }).id;
  for (const one of ['per_max', 'per_lena']) d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat, one]);
  return { d, c: call(d, chat) };
}

test('the hang-up of a stay never makes the next stay\'s join too late', async () => {
  const { c } = threeIn();
  const phone = (pc: string, stay: string): CallJoin => ({ ...c.leg(pc, 'dev_phone'), stay });
  await c.synced(phone('lena_two', 'stay_1'));
  const join = c.line(phone('lena_pc', 'stay_2')), leave = c.line(phone('lena_pc', 'stay_1'), { left: true }); // her phone's app started again and joined by her other PC, which ends the stay before
  await c.take('lena_pc', leave);
  assert.deepEqual(c.legs(), [], 'the stay before is over');
  await c.take('lena_pc', join);
  assert.deepEqual(c.legs(), ['lena_pc/device:dev_phone'], 'the join told late');
  await c.take('lena_two', leave);
  assert.deepEqual(c.legs(), ['lena_pc/device:dev_phone'], 'the hang-up of the stay before, come again');
});

test('a hang-up told to the person\'s other PC ends its stay here, whatever the clocks say and whoever brings it first', async () => {
  const { d, c } = threeIn();
  const max = { ...c.leg('max_pc'), stay: 'stay_1' };
  const leave = { ...c.line(max, { left: true }, '1.2.1'), by: 'stan_two' };
  d.clock.advance(60_000); // this PC's clock is ahead of the other one's
  c.note('max_pc', { device: max });
  await c.take('lena_pc', leave);
  assert.deepEqual(c.legs(), ['max_pc/device:pc'], 'another CEO\'s PC speaks for no employee');
  await c.take('stan_two', leave);
  assert.deepEqual(c.legs(), [], 'the PC he told it to brings it');
});

test('a hang-up ends a call between two people when it comes from one of them in it', async () => {
  const d = desk();
  d.org.add(agent('ag_tom', 'ag_tom'));
  const chat = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' }).id;
  d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_lena', 'human', 1)", [chat]);
  const c = call(d, chat);
  c.note('lena_pc', { left: true, hungUp: true });
  await c.synced({ ...c.leg('lena_pc'), personId: 'per_lena' }, true);
  assert.equal(c.now().endedAt, undefined);
  c.note('lena_pc');
  c.note('lena_pc', { left: true, hungUp: true });
  assert.notEqual(c.now().endedAt, undefined);
});

/** A call between Stan and Lena, who has a second PC: her phone is in it by that one. `phone`: it on a PC, by a stay; `next`: the stay it is in by now. */
async function twoIn() {
  const d = desk();
  d.repo.upsert(record('lena_two'));
  d.numbers.put({ list: 'devices', entry: entry(5, LENA, 'lena_two') });
  whose(d.db, { lena_two: LENA });
  d.org.add(agent('ag_tom', 'ag_tom'));
  const chat = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' }).id;
  d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_lena', 'human', 1)", [chat]);
  const c = call(d, chat);
  const phone = (pc: string, stay?: string, next?: string): CallJoin => ({ ...c.leg(pc, 'dev_phone'), ...(stay ? { stay } : {}), ...(next ? { next } : {}) });
  await c.take('lena_two', c.line(phone('lena_two', 'stay_1'), {}, '2.5.1'));
  assert.deepEqual(c.legs(), ['lena_two/device:dev_phone']);
  return { c, phone };
}

test('a phone that moved to the person\'s other PC stays in the call of two, also when the end of its earlier stay comes before its join', async () => {
  const { c, phone } = await twoIn();
  const join = c.line(phone('lena_pc', 'stay_2')), moved = c.line(phone('lena_pc', 'stay_1', 'stay_2'), { left: true });
  await c.take('lena_pc', moved);
  assert.deepEqual([c.legs(), c.now().endedAt], [['lena_pc/device:dev_phone'], undefined], 'in by the stay it goes on with');
  await c.take('lena_pc', join);
  assert.deepEqual([c.legs(), c.now().endedAt], [['lena_pc/device:dev_phone'], undefined], 'the join told late');
  assert.equal(JSON.stringify(c.now()).includes('"next"'), false, 'the row keeps nothing of it');
  await c.take('lena_pc', c.line(phone('lena_pc', 'stay_2'), { left: true }));
  assert.deepEqual([c.legs(), c.now().endedAt !== undefined], [[], true], 'then she hangs up');
});

test('a phone that moved and hung up, all told late: the call of two ends', async () => {
  for (const first of ['moved', 'hungUp'] as const) {
    const { c, phone } = await twoIn();
    const join = c.line(phone('lena_pc', 'stay_2'));
    const told = { moved: c.line(phone('lena_pc', 'stay_1', 'stay_2'), { left: true }), hungUp: c.line(phone('lena_pc', 'stay_2'), { left: true }) };
    await c.take('lena_pc', told[first]);
    assert.equal(c.now().endedAt, undefined, first);
    await c.take('lena_pc', told[first === 'moved' ? 'hungUp' : 'moved']);
    assert.deepEqual([c.legs(), c.now().endedAt !== undefined], [[], true], first);
    await c.take('lena_pc', join);
    assert.deepEqual(c.legs(), [], 'the late join joins nobody');
  }
});

test('a hang-up that names no next stay ends the call of two as before', async () => {
  const { c, phone } = await twoIn();
  await c.take('lena_pc', c.line(phone('lena_pc', 'stay_1'), { left: true }));
  assert.deepEqual([c.legs(), c.now().endedAt !== undefined], [[], true]);
});

test('a phone that moved and then lost its link is not in the call by the late word of its move, and nobody hung up', async () => {
  const { c, phone } = await twoIn();
  const moved = c.line(phone('lena_pc', 'stay_1', 'stay_2'), { left: true }), dropped = c.line(phone('lena_pc'), { left: true, hungUp: false });
  await c.take('lena_pc', dropped);
  await c.take('lena_pc', moved);
  assert.deepEqual([c.legs(), c.now().endedAt], [[], undefined]);
});

/** Every order of these. */
const orders = <T>(all: readonly T[]): T[][] => (all.length < 2 ? [[...all]] : all.flatMap((one, at) => orders(all.filter((_, other) => other !== at)).map((rest) => [one, ...rest])));
/** Which stay each leg of the row has. */
const staysOf = (c: ReturnType<typeof call>) => c.now().stays ?? {};

/** Lena's phone goes from her second PC to her first and hangs up there, as both PCs tell it: `cleared` is her second PC's word that its leg is gone. */
async function movedAway() {
  const { c, phone } = await twoIn();
  return { c, phone, told: {
    joined: c.line(phone('lena_pc', 'stay_2')),
    moved: c.line(phone('lena_pc', 'stay_1', 'stay_2'), { left: true }),
    cleared: c.line(phone('lena_two', 'stay_1', 'stay_2'), { left: true, hungUp: false }, '2.5.2'),
    hungUp: c.line(phone('lena_pc', 'stay_2'), { left: true }),
  } };
}

test('a phone that moved, told by both PCs of the person: the call of two ends with its hang-up and not before, in every order', async () => {
  for (const order of orders(['joined', 'moved', 'cleared', 'hungUp'] as const)) {
    const { c, told } = await movedAway(), how = order.join(', ');
    for (const [at, one] of order.entries()) {
      await c.take(told[one].by, told[one]);
      assert.notEqual(staysOf(c)['lena_two/device:dev_phone'], 'stay_2', `${how}: the PC it left never has the new stay`);
      if (!order.slice(0, at + 1).includes('hungUp')) assert.equal(c.now().endedAt, undefined, `${how}: running after ${one}`);
    }
    assert.deepEqual([c.legs(), c.now().endedAt !== undefined], [[], true], how);
  }
});

test('the PC a phone left tells it first in one batch, for the other one\'s clock is ahead: the phone stays in the call of two', async () => {
  const { c, told } = await movedAway();
  const ahead = (wire: typeof told.joined) => ({ ...wire, at: wire.at + 60_000, s: { ...wire.s, created_at: wire.s.created_at + 60_000 } });
  await c.take('lena_pc', ahead(told.joined), ahead(told.moved), told.cleared);
  assert.deepEqual([c.legs(), staysOf(c)['lena_pc/device:dev_phone'], c.now().endedAt], [['lena_pc/device:dev_phone'], 'stay_2', undefined]);
  assert.equal(JSON.stringify(c.now()).includes('"next"'), false, 'the row keeps nothing of it');
  await c.take('lena_pc', ahead(told.hungUp));
  assert.deepEqual([c.legs(), c.now().endedAt !== undefined], [[], true], 'then she hangs up');
});

test('the PC a phone left says so directly: its leg is gone, the phone is awaited, and its hang-up ends the call of two also without its join', async () => {
  const { c, phone, told } = await movedAway();
  c.note('lena_two', { device: phone('lena_two', 'stay_1', 'stay_2'), left: true, hungUp: false });
  assert.deepEqual([c.legs(), c.now().endedAt], [[], undefined], 'on its way');
  await c.take('lena_pc', told.hungUp);
  assert.notEqual(c.now().endedAt, undefined);
});

test('a phone that moved is awaited also when nobody else is in: a call whose holder went out ends only without it', async () => {
  for (const lost of [false, true]) {
    const { c } = threeIn();
    const phone = (pc: string, stay?: string, next?: string): CallJoin => ({ ...c.leg(pc, 'dev_phone'), ...(stay ? { stay } : {}), ...(next ? { next } : {}) });
    c.note('max_pc');
    c.log.end(c.id, 'pc'); // only an employee's PC is in, which takes no call over: the call stays here, its holder is out
    await c.take('lena_two', c.line(phone('lena_two', 'stay_1'), {}, '2.5.1'));
    c.note('max_pc', { left: true, hungUp: true });
    assert.deepEqual([c.now().holderOut, c.legs(), c.now().endedAt], [true, ['lena_two/device:dev_phone'], undefined], 'her phone alone is in');
    const joined = c.line(phone('lena_pc', 'stay_2')), dropped = c.line(phone('lena_pc'), { left: true, hungUp: false });
    const cleared = c.line(phone('lena_two', 'stay_1', 'stay_2'), { left: true, hungUp: false }, '2.5.2');
    if (lost) { await c.take('lena_pc', joined); await c.take('lena_pc', dropped); }
    await c.take('lena_two', cleared);
    assert.equal(c.now().endedAt !== undefined, lost, lost ? 'it came, and its link was lost: nobody is in' : 'it is on its way');
    if (!lost) { await c.take('lena_pc', joined); assert.deepEqual([c.legs(), c.now().endedAt], [['lena_pc/device:dev_phone'], undefined]); }
  }
});

test('a late row that still names a phone on the PC it left: that PC tells the move, not a hang-up, and the hang-up only when there was one', async () => {
  const d = desk(TWO_CEOS, [LENA, STAN]); // Lena's PC; Stan's holds the call, her phone goes to her second PC
  d.org.add(agent('ag_tom', 'ag_tom'));
  const chat = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' }).id;
  d.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_lena', 'human', 1)", [chat]);
  const c = call(d, chat);
  c.heldBy('lena_pc');
  const log = new CallLog(() => d.services as never);
  log.chatOf = () => chat;
  const phone = (pc: string, stay: string, next?: string): CallJoin => ({ ...c.leg(pc, 'dev_phone'), stay, ...(next ? { next } : {}) });
  assert.equal(log.attach(chat, c.id, { key: 'dev_phone', name: 'stan_pc', stay: 'stay_1', personId: 'user:2' }).kind, 'join');
  /** What this PC told of the phone's leaves since the last look: its stay, the next one, whether it hung up. */
  let seen = 0;
  const told = () => {
    const all = d.chats.messages(chat, { limit: 50 }).map((message) => message.meta.status?.details as { device?: CallJoin; left?: boolean; hungUp?: boolean } | undefined).filter((one) => one?.left && one.device?.pc === 'stan_pc');
    return all.slice(seen, seen = all.length).map((one) => [one!.device!.stay, one!.device!.next, one!.hungUp === true]);
  };
  let said = 0;
  /** The call's row comes from Stan's PC, which wrote it before it heard of the move. */
  const late = () => c.rewrite((row) => ({ ...row, lines: [{ at: ++said, from: 'agent:ag_tom', text: 'Hello' }], joined: [c.leg('stan_pc', 'dev_phone')], stays: { 'stan_pc/device:dev_phone': 'stay_1' } } as never));
  late();
  assert.deepEqual(told(), [], 'the phone is in here');
  await c.take('stan_two', c.line(phone('stan_two', 'stay_1', 'stay_2'), { left: true }, '2.2.1'));
  assert.equal(log.live(chat, c.id, 'dev_phone'), false, 'it is on the other PC now');
  late();
  assert.deepEqual(told(), [['stay_1', 'stay_2', false]], 'the move');
  late();
  assert.deepEqual(told(), [], 'told once');
  await c.take('stan_two', c.line(phone('stan_two', 'stay_2'), { left: true }, '2.2.2'));
  late();
  assert.deepEqual(told(), [['stay_1', undefined, true]], 'the hang-up');
  late();
  assert.deepEqual(told(), [], 'told once');
  log.stop();
});

test('a link that dropped counts also after the end of an earlier stay was told once more', async () => {
  const { c } = threeIn();
  const phone = (stay?: string): CallJoin => ({ ...c.leg('lena_pc', 'dev_phone'), ...(stay ? { stay } : {}) });
  await c.take('lena_pc', c.line(phone('stay_2')));
  const dropped = c.line(phone(), { left: true, hungUp: false }), again = c.line(phone('stay_1'), { left: true });
  await c.take('lena_pc', again);
  assert.deepEqual(c.legs(), ['lena_pc/device:dev_phone'], 'only the stay before is over');
  await c.take('lena_pc', dropped);
  assert.deepEqual(c.legs(), [], 'the drop');
});

test('my other PC speaks for an employee only in what it wrote itself, never in what it passes on', async () => {
  const { c } = threeIn();
  const max = c.leg('max_pc');
  c.note('max_pc');
  await c.take('stan_two', { ...c.line(max, { left: true }, '2.3.90'), by: 'lena_pc' });
  assert.deepEqual(c.legs(), ['max_pc/device:pc'], 'written on another CEO\'s PC');
  await c.take('stan_two', { ...c.line(max, { left: true }, 'msg_old_1'), by: 'stan_two' });
  assert.deepEqual(c.legs(), ['max_pc/device:pc'], 'nobody knows where it was written');
  await c.take('stan_two', { ...c.line(max, { left: true }, '1.2.90'), by: 'stan_two' });
  assert.deepEqual(c.legs(), [], 'written on my other PC');
  await c.take('stan_two', c.line(c.leg('stan_two')));
  assert.deepEqual(c.legs(), [], 'a join of my own PC that another CEO\'s PC wrote');
  await c.take('stan_two', c.line(c.leg('stan_two'), {}, '1.2.91'));
  assert.deepEqual(c.legs(), ['stan_two/device:pc']);
});

test('a hang-up another PC brought first, while the call was held elsewhere, counts when the right PC brings it', async () => {
  const { c } = threeIn();
  const max = { ...c.leg('max_pc'), stay: 'stay_1' };
  c.note('max_pc', { device: max });
  const leave = { ...c.line(max, { left: true }, '1.2.90'), by: 'stan_two' };
  c.away();
  await c.take('lena_pc', leave);
  c.back();
  assert.ok(c.legs().includes('max_pc/device:pc'), 'another CEO\'s PC speaks for no employee');
  await c.take('stan_two', leave);
  assert.equal(c.legs().includes('max_pc/device:pc'), false);
});

test('a call goes on at a PC whose person takes part in it, never at another', () => {
  const d = desk();
  d.org.add(agent('ag_tom', 'ag_tom'));
  const chat = d.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: '' }).id;
  const next = (...pcs: string[]) => {
    const c = call(d, chat);
    c.put(pcs.map((pc) => c.leg(pc)));
    c.log.end(c.id, 'pc');
    return c.now().pc;
  };
  assert.equal(next('lena_pc', 'stan_two'), 'stan_two');
  assert.equal(next('lena_pc'), 'stan_pc');
});
