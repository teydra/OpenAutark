// 25.12.2026 (5.1.40): somebody joins a company as a member and becomes a CEO of it later. Their PC keeps the marks of what
// came from the company (kv 'sync.origin') and took its agents for an employer's: their wakes ended there, so no agent
// ever answered them. Now the marks of a company its person leads by now no longer say so (employee.ts fromEmployer).
// First two linked PCs, then Lena's PC alone, one test per reader; each also shows the member before and after.
// Owns: these assertions only. Never: a real mesh, an engine or an agent's answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { joinToday, link, makePc, Net, record, relink, settle, unitCalls, type Pc } from './sync-net.ts';
import { noteAway, settleAway } from '../../../src/runtime/agents/dispatch-wait-lines.ts';
import { settleAll } from '../../../src/runtime/company/rows.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { fromEmployer, planFrom } from '../../../src/runtime/devices/sync/employee.ts';
import { homeElsewhere, homesOf, linkOf } from '../../../src/runtime/devices/sync/home.ts';
import { WakeHandOver, WAKES_METHOD } from '../../../src/runtime/devices/sync/wakes.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { companyPlansOnly } from '../../../src/runtime/routing/company-plans.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const MIRA = 'ag_mira';
const PER_LENA = 'per_lena000001';
const [STAN, LENA] = [1, 2];
type Role = 'ceo' | 'member';
const user = (n: number, ref: string, role: Role): UserEntry => ({ n, kind: 'human', name: ref, role, ref, status: 'active', addedAt: n });
const entry = (n: number, owner: number, ref: string): DeviceEntry => ({ n, user: owner, kind: 'pc', name: ref, key: `key_${ref}`, commOnly: false, addedAt: 100 + n, ref });

// ------------------------------------------------------------------ two linked PCs

/** The PC's org reads the agents table, as the real one does. */
function dbOrg(pc: Pc): void {
  const repo = new AgentRepo(pc.h.db);
  Object.assign(pc.h.org, {
    get: (id: string) => repo.get(id),
    require: (id: string) => { const found = repo.get(id); if (!found) throw new Error(`missing ${id}`); return found; },
    list: () => repo.list(),
    add: (one: Agent) => { repo.save(one); return one; },
  });
}

/** Stan's PC dev_a, where Mira normally lives, and Lena's PC dev_e, which joined the company as a member's; `role` changes hers on both. */
async function company(settings = full, memberHome?: string) {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  dbOrg(a);
  dbOrg(e);
  a.h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)`, [PER_LENA]);
  a.h.org.add(agent(MIRA, 'Mira', { createdAt: a.h.clock.now() - 20_000, deviceId: memberHome }));
  a.h.db.run('UPDATE agents SET model_policy = ?, permissions = ?, budget = ? WHERE id = ?', [settings.model_policy, settings.permissions, settings.budget, MIRA]);
  joinToday(a, e, PER_LENA);
  if (memberHome) {
    const member = net.member('per_other00001');
    for (const pc of [a, e]) {
      pc.numbers.know({ list: 'devices', entry: entry(3, member.n, memberHome) });
      pc.repo.upsert(record(memberHome, { personId: member.ref }));
    }
  }
  relink(net);
  await settle();
  const lists = createNumbers({ db: e.h.db, clock: e.h.clock, stampIds: true });
  const role = async (next: Role) => {
    const hers = { ...net.member(PER_LENA), role: next };
    net.users.set(hers.n, hers); // link() copies this list back to both PCs
    for (const pc of [a, e]) {
      pc.numbers.know({ list: 'users', entry: hers });
      // Once a CEO has the people row, that row says their role to the real numbers island.
      pc.h.db.run('UPDATE people SET scopes = ? WHERE id = ?', [JSON.stringify(next === 'ceo' ? { role: next } : {}), PER_LENA]);
    }
    lists.put({ list: 'users', entry: hers });
    settleAll(e.h.db, lists); // as service.ts does when lists came
    if (next === 'ceo') link(a, e); else link(a, e, PER_LENA);
    relink(net);
    await settle();
  };
  /** Lena's line woke Mira on her PC: how many wakes for her stand on Stan's PC and on Lena's once it settled. */
  const ask = async (chat: string) => {
    const calls = net.calls.length;
    e.h.services.wakes.wake({ agentId: MIRA, reason: 'message', conversationId: chat });
    e.sync.resume('dev_a');
    await settle();
    const count = (pc: Pc) => pc.h.wakeRows().filter((wake) => wake.agent_id === MIRA && wake.conversation_id === chat).length;
    return { a: count(a), e: count(e), sent: net.calls.slice(calls).filter((call) => call.method === WAKES_METHOD).length };
  };
  return { net, a, e, role, ask };
}

test('a member who became a CEO: what they write to an agent wakes it on the PC it lives on', async () => {
  const { e, role, ask } = await company();
  const mark = () => new KvRepo(e.h.db).get<string>('sync.origin', `agents/${MIRA}`);
  assert.equal(mark(), 'dev_a', 'the agent came from the company');
  assert.equal(homeElsewhere(e.h.services, MIRA), 'dev_a');
  assert.equal((await ask('cnv_member')).sent, 0, "a member's PC hands no wake over: the company's PC delivers their line");

  await role('ceo');
  assert.equal(mark(), 'dev_a', 'the mark is kept');
  assert.deepEqual(await ask('cnv_ceo'), { a: 1, e: 0, sent: 1 }, 'it went to the PC the agent lives on');

  await role('member');
  assert.equal((await ask('cnv_again')).sent, 0, 'a member again: as before');
});

test('the later CEO sends a chat line: it arrives and wakes Mira once, on her home PC alone', async () => {
  const { net, a, e, role } = await company();
  await role('ceo');
  const chat = e.h.chats.create({ agentIds: [MIRA], createdBy: 'human' });
  const line = e.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Hello Mira' });
  e.sync.resume(a.id);
  await settle();
  assert.ok(a.h.chats.messages(chat.id).some((m) => m.id === line.id && m.body === line.body));
  const wakes = (pc: Pc) => pc.h.wakes.list(MIRA).filter((w) => w.reason === 'message' && w.conversationId === chat.id);
  assert.equal(wakes(a).length, 1);
  assert.equal(wakes(e).length, 0);
  a.h.wakes.done(a.h.wakes.claim(MIRA).map((w) => w.id));
  relink(net);
  await settle();
  assert.equal(wakes(a).length + wakes(e).length, 0);
  assert.equal(net.calls.filter((call) => call.method === WAKES_METHOD).length, 1);
});

const CHOICE = JSON.stringify({ pin: 'provider:model' });
const RIGHTS = JSON.stringify({ tools: ['read'] });
const BUDGET = JSON.stringify({ limit: 3 });
const setupOf = (pc: Pc) => pc.h.db.get<{ model_policy: string; permissions: string; budget: string }>(
  'SELECT model_policy, permissions, budget FROM agents WHERE id = ?', [MIRA]);
const full = { model_policy: CHOICE, permissions: RIGHTS, budget: BUDGET };
const defaults = { model_policy: '{}', permissions: '{}', budget: '{}' };

function rename(pc: Pc): void {
  pc.h.org.add({ ...pc.h.org.require(MIRA), name: 'Maria', updatedAt: pc.h.clock.now() + 1 });
  pc.h.bus.emit('agent.upserted', pc.h.org.require(MIRA));
}

test('the later CEO reads the settings even at the same version; a rename keeps them on both PCs', async () => {
  const { a, e, role } = await company();
  assert.equal(setupOf(e)?.model_policy, '{}');
  await role('ceo');
  assert.deepEqual({ ...setupOf(e) }, full);
  rename(e);
  await settle();
  for (const pc of [a, e]) {
    assert.equal(pc.h.org.require(MIRA).name, 'Maria');
    assert.deepEqual({ ...setupOf(pc) }, full);
  }
});

function earlier(e: Pc): void {
  new KvRepo(e.h.db).delete('sync.feed', 'agentSetup');
  e.h.db.run("UPDATE feed SET h = '' WHERE kind = 'agents' AND id = ?", [MIRA]);
}

for (const when of ['before filling', 'after filling', 'after relay upgrade']) test(`a new CEO’s second PC meets the earlier app: rename ${when}`, async () => {
  const expected = when === 'after relay upgrade' ? defaults : full;
  const { net, a, e, role } = await company(expected);
  net.part(a, e);
  earlier(e); // no mark: the old app passes on all three SQLite defaults as strings
  const other = makePc(net, 'dev_second', { user: e.device.user });
  dbOrg(other);
  net.part(a, other);
  link(e, other);
  await settle();
  assert.equal(new KvRepo(other.h.db).get('sync.origin', 'agents/' + MIRA), a.id);
  assert.deepEqual({ ...setupOf(other) }, defaults);
  net.part(e, other);
  await role('ceo');
  link(e, other); // both now CEOs, but the earlier app still has only the member's copy
  if (when === 'before filling') rename(other);
  const sent = unitCalls(net, 'agents').length;
  net.together(e, other);
  relink(net);
  await settle();
  assert.ok(unitCalls(net, 'agents').slice(sent).includes(e.id + '>' + other.id));
  assert.equal(await other.sync.core.itemOf('agents', MIRA), undefined);
  const target = when === 'after relay upgrade' ? e : other;
  if (target === e) e.restart(); // the upgraded relay can now pass on genuine defaults
  else net.part(e, other);
  link(a, target);
  net.together(a, target);
  relink(net);
  await settle();
  assert.deepEqual({ ...setupOf(other) }, expected);
  if (when !== 'before filling') rename(other);
  await settle();
  assert.equal(a.h.org.require(MIRA).name, 'Maria');
  assert.deepEqual({ ...setupOf(a) }, expected);
});

async function offline(change: string, app: 'current' | 'earlier', memberHome?: string) {
  const { net, a, e, role } = await company(full, memberHome);
  assert.equal(e.h.org.require(MIRA).deviceId, memberHome ?? a.id);
  assert.deepEqual({ ...setupOf(e) }, defaults);
  assert.equal(new KvRepo(e.h.db).get('sync.origin', 'agents/' + MIRA), a.id);
  net.part(a, e);
  if (app === 'earlier') earlier(e);
  await role('ceo');
  for (const step of change.split(' then ')) {
    if (step === 'rename') rename(e);
    else {
      e.h.org.add({ ...e.h.org.require(MIRA), deviceId: undefined });
      e.h.bus.emit('agent.upserted', e.h.org.require(MIRA));
    }
  }
  const edit = e.sync.core.feed.get('agents', MIRA)!;
  assert.equal(edit.by, e.id);
  assert.ok(edit.l > a.sync.core.feed.get('agents', MIRA)!.l);
  e.restart();
  if (memberHome) assert.equal(e.sync.core.peer(memberHome)?.user.role, 'member');
  assert.equal(await e.sync.core.itemOf('agents', MIRA), undefined);
  net.together(a, e);
  relink(net);
  await settle();
  for (const pc of [a, e]) {
    const mira = pc.h.org.require(MIRA);
    assert.equal(mira.name, change.includes('rename') ? 'Maria' : 'Mira');
    assert.equal(mira.deviceId ?? pc.id, change.includes('move') ? e.id : memberHome ?? a.id);
    assert.deepEqual({ ...setupOf(pc) }, full);
  }
}

test('a rename before the full row waits across a restart, then travels with the settings', () => offline('rename', 'current'));
test("an earlier app's rename gets the settings from the company when the agent runs on a member's PC", () => offline('rename', 'earlier', 'dev_b'));
for (const change of ['rename', 'move', 'rename then move', 'move then rename']) {
  test(`an earlier app's offline ${change} travels after upgrade with the company's settings`, () => offline(change, 'earlier'));
}

test('an exact company version survives the upgrade scan even after a local edit', async () => {
  const { net, a, e, role } = await company();
  net.part(a, e);
  await role('ceo');
  const current = (await a.sync.core.itemOf('agents', MIRA))!;
  rename(e);
  new KvRepo(e.h.db).delete('sync.feed', 'agentSetup');
  e.restart();
  await e.sync.receive([{ ...current, l: current.l - 1 }], a.id);
  assert.equal(await e.sync.core.itemOf('agents', MIRA), undefined);
  await e.sync.receive([current], a.id);
  assert.deepEqual({ ...setupOf(e) }, full);
  assert.equal(e.h.org.require(MIRA).name, 'Maria');
});

test('an earlier local edit waits for its source, not a third PC’s older copy', async () => {
  const { net, a, e, role } = await company();
  net.part(a, e);
  const third = makePc(net, 'dev_third');
  net.part(third, e);
  link(third, e, PER_LENA);
  const current = (await a.sync.core.itemOf('agents', MIRA))!;
  const stale = { ...current, l: current.l - 1 };
  await e.sync.receive([stale], third.id);
  const kv = new KvRepo(e.h.db);
  assert.equal(kv.get('sync.origin', 'agents/' + MIRA), a.id, 'a skipped version does not change the source');
  earlier(e);
  kv.set('sync.origin', 'agents/' + MIRA, third.id, 0); // earlier apps did change it
  await role('ceo');
  link(third, e);
  rename(e);
  e.restart();
  await e.sync.receive([stale], third.id);
  assert.equal(await e.sync.core.itemOf('agents', MIRA), undefined);
  await e.sync.receive([current], a.id);
  assert.deepEqual({ ...setupOf(e) }, full);
});

test('defaults of a local agent and of an agent moved here by the company still travel after upgrade', async () => {
  const { net, a, e, role } = await company();
  a.h.db.run("UPDATE agents SET device_id = ?, model_policy = '{}', permissions = '{}', budget = '{}' WHERE id = ?", [e.id, MIRA]);
  a.h.bus.emit('agent.upserted', a.h.org.require(MIRA));
  await settle();
  assert.equal(e.h.org.require(MIRA).deviceId, undefined);
  assert.equal(e.sync.core.feed.get('agents', MIRA)?.by, a.id);
  net.part(a, e);
  await role('ceo');
  earlier(e);
  e.h.org.add(agent('ag_local', 'Local'));
  e.restart();
  for (const id of ['ag_local', MIRA]) assert.equal((await e.sync.core.itemOf('agents', id))?.s?.model_policy, '{}');
});

test('the first pull after an upgrade also asks for the agent an earlier app already passed', async () => {
  const { net, a, e, role } = await company();
  net.part(a, e);
  await role('ceo');
  // Earlier app: a member copy, no setup mark, already through the list as a CEO.
  earlier(e);
  const kv = new KvRepo(e.h.db);
  kv.set('sync.pos', a.id, {
    after: a.sync.core.feed.latest(), epoch: a.sync.core.feed.epoch() + '.other', retry: [], first: false,
    ownRow: true, cleared: true, terms: true, back: true, deviceUse: true, plans: true,
  }, 0);
  e.restart();
  net.together(a, e);
  relink(net);
  await settle();
  assert.deepEqual({ ...setupOf(e) }, full);
});

test('a CEO who was a member again gets the model chosen meanwhile', async () => {
  const { a, e, role } = await company();
  await role('ceo');
  await role('member');
  a.h.org.add({ ...a.h.org.require(MIRA), name: 'Mia', modelPolicy: { pin: 'provider:second' }, updatedAt: a.h.clock.now() });
  a.h.bus.emit('agent.upserted', a.h.org.require(MIRA));
  await settle();
  assert.equal(e.h.org.require(MIRA).name, 'Mia');
  assert.notEqual(e.h.org.require(MIRA).modelPolicy.pin, 'provider:second');
  await role('ceo');
  assert.equal(e.h.org.require(MIRA).modelPolicy.pin, 'provider:second');
});

// ------------------------------------------------------------------ Lena's PC alone

/** Marks what came from `origin`: the agent Mira and the plan. */
function marks(db: Db, origin = 'office'): void {
  const kv = new KvRepo(db);
  kv.set('sync.origin', `agents/${MIRA}`, origin, 1);
  kv.set('sync.origin', 'accounts/acc_company', origin, 1);
}

/** Lena's PC in the company of the PC 'office', where Mira lives: a member's at first. `on`: the PCs in reach; `asked`: those asked to start. */
function desk() {
  const h = setup();
  const repo = new DevicesRepo(h.db);
  repo.upsert(record('lena_pc', { self: true }));
  repo.upsert(record('office', { name: 'Office', joinedAs: 'employee', caps: { wakeKey: 'k' } as never }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  numbers.join({ users: [user(STAN, 'human', 'ceo'), user(LENA, PER_LENA, 'member')], devices: [entry(1, STAN, 'office'), entry(2, LENA, 'lena_pc')] }, { user: LENA, device: 2 });
  const role = (next: Role) => { numbers.put({ list: 'users', entry: user(LENA, PER_LENA, next) }); settleAll(h.db, numbers); };
  role('member');
  const on = new Set<string>();
  const asked: string[] = [];
  h.services.devices = {
    self: () => repo.self()!, list: () => repo.list(), online: (id: string) => on.has(id), call: async () => ({ ok: true }),
    startResting: async (id: string) => { asked.push(id); return 'taken'; },
  } as never;
  h.org.add(agent(MIRA, 'Mira', { deviceId: 'office' }));
  marks(h.db);
  const link = () => linkOf(repo.get('office'))?.kind;
  assert.equal(link(), 'employer', "the rig: a member's PC, linked to the company's");
  return { ...h, repo, numbers, role, on, asked, link };
}

test('whose an agent is follows the role of the person, and its mark is never touched', () => {
  const d = desk();
  assert.equal(fromEmployer(d.db, MIRA), true, 'a member');
  d.role('ceo');
  assert.equal(d.link(), 'ceo');
  assert.equal(fromEmployer(d.db, MIRA), false, 'a CEO of that company');
  assert.equal(planFrom(d.db, 'acc_company'), 'office', "a plan of the company does not become the person's own by it");
  d.role('member');
  assert.equal(fromEmployer(d.db, MIRA), true, 'a member again');
  assert.equal(fromEmployer(d.db, 'ag_own'), false, "the person's own agent has no mark");
});

test('the PC the agents came from was removed: still the employer\'s for a member, no longer for a CEO', () => {
  const d = desk();
  d.repo.patch('office', { status: 'revoked', revokedAt: 5 });
  assert.equal(d.link(), undefined, 'no link says anything here');
  assert.equal(fromEmployer(d.db, MIRA), true);
  assert.equal(homeElsewhere(d.services, MIRA), 'office', "a company agent does not begin to run on a member's PC");
  d.role('ceo');
  assert.equal(fromEmployer(d.db, MIRA), false);
  assert.equal(homeElsewhere(d.services, MIRA), undefined, "as on every CEO's PC: an agent whose PC is gone runs here");
});

test('a CEO of an own company who works for another firm: that firm\'s agents stay its own', () => {
  const h = setup();
  const repo = new DevicesRepo(h.db);
  repo.upsert(record('lena_pc', { self: true }));
  repo.upsert(record('office', { joinedAs: 'employee' })); // the firm's PC: never in the list of Lena's company
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  numbers.join({ users: [user(1, 'human', 'ceo')], devices: [entry(1, 1, 'lena_pc')] }, { user: 1, device: 1 });
  settleAll(h.db, numbers);
  marks(h.db);
  assert.equal(linkOf(repo.get('office'))?.kind, 'employer');
  assert.equal(fromEmployer(h.db, MIRA), true);
  marks(h.db, 'office_two'); // another PC of that firm, one this PC never met
  assert.equal(fromEmployer(h.db, MIRA), true, 'what is not known here changes nothing');
});

test('the dispatcher keeps a wake of such an agent for its PC, and the chat says that the PC is away', async () => {
  const d = desk();
  const chat = d.chats.create({ agentIds: [MIRA], createdBy: 'human', title: '' });
  const says = () => d.db.all('SELECT id FROM messages WHERE conversation_id = ?', [chat.id]).length;
  const wake = async () => { d.wakes.wake({ agentId: MIRA, reason: 'message', conversationId: chat.id }); await flush(); };
  d.dispatcher.start();
  await wake();
  assert.equal(d.wakes.pending(MIRA), 0, 'a member: the company delivers the line itself');
  assert.equal(says(), 0);
  d.role('ceo');
  await wake();
  assert.equal(d.wakes.pending(MIRA), 1, 'a CEO: it waits for the hand-over');
  assert.equal(says(), 1, 'and the chat says so');
  assert.equal(d.executor.calls.length, 0, 'no turn on this PC');
});

test('an agent that moved to another PC out of reach gets its waiting line again', () => {
  const d = desk();
  d.repo.upsert(record('lab', { name: 'Lab' }));
  const chat = d.chats.create({ agentIds: [MIRA], createdBy: 'human', title: '' });
  d.wakes.wake({ agentId: MIRA, reason: 'message', conversationId: chat.id });
  const away = () => new KvRepo(d.db).get<{ away: string }>('away-lines', `${MIRA}:${chat.id}`)?.away;
  const moved = () => {
    d.org.add(agent(MIRA, 'Mira', { deviceId: 'office' }));
    noteAway(d.services, MIRA, 'office');
    assert.equal(away(), 'office');
    d.org.add(agent(MIRA, 'Mira', { deviceId: 'lab' }));
    settleAway(d.services);
    return away();
  };
  assert.equal(moved(), undefined, 'a member: none of theirs waits here');
  d.role('ceo');
  assert.equal(moved(), 'lab');
});

test('a PC that leaves while a wake waits for it is asked to start', async () => {
  const d = desk();
  d.wakes.wake({ agentId: MIRA, reason: 'message', conversationId: 'cnv_x' });
  await flush();
  const wakes = new WakeHandOver(d.services, { pull: async () => true, agree: async () => undefined } as never);
  const off = wakes.attach();
  const leaves = () => { for (const status of ['online', 'offline'] as const) d.bus.emit('device.upserted', { ...d.repo.get('office')!, status }); };
  leaves();
  assert.deepEqual(d.asked, [], "a member's PC asks for nobody");
  d.role('ceo');
  leaves();
  assert.deepEqual(d.asked, ['office']);
  off();
});

test('such an agent is at home on the CEOs\' PCs, and its turn here sees every plan of this PC', () => {
  const d = desk();
  const account = (id: string) => ({ id, enabled: true });
  const list = [account('acc_company'), account('acc_lena')];
  const s = { db: d.db, accounts: { list: () => list, candidates: () => list } } as unknown as RuntimeServices;
  const sees = () => companyPlansOnly(s, { id: MIRA, name: 'Mira' }).accounts.list().map((one) => one.id);
  assert.deepEqual(homesOf(d.db, { id: MIRA }), []);
  assert.deepEqual(sees(), ['acc_company'], "a member: the company's plans only");
  d.role('ceo');
  assert.deepEqual(homesOf(d.db, { id: MIRA }), ['lena_pc', 'office']);
  assert.deepEqual(sees(), ['acc_company', 'acc_lena']);
});
