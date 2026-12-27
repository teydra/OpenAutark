// One company (owner 02.12.2026: equal devices and equal users, one numbers list): an employee's PC from before – a company
// of its own, company-4's shape (its own person `human`, its own agents and a person record, a CEO notebook and a phone of
// its own, the company's agent and chat it got from the employer, the employer's PC stored unnumbered) – goes through the
// switch at its first link with the company's CEO PC, with the real numbers island on both: it joins the company's lists
// (its person is that user, its own agents, person and devices above the company's numbers, what it stamped before
// re-stamped), and from then on the link is one company's – nothing lost, no two things under one id, the person sees
// exactly their part in their own terms, the CEO and the person's agents are named on the other side.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { row } from '../accounts/harness.ts';
import { agent } from '../chat/harness.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { chatRefOf } from '../../../src/shared/model/chat-ref.ts';
import type { Stamp } from '../../../src/shared/stamp.ts';
import { linkOf } from '../../../src/runtime/devices/sync/home.ts';
import { record } from './sync-net.ts';
import { device, quiet, rowsOf, World, type Device } from './switch-rig.ts';

const T = Date.UTC(2026, 10, 20, 9, 0, 0);
const ALEX = 'per_stan0001';
const SHARED = 'ch_shared000001';

function hire(pc: Device, id: string, name: string, at: number): void {
  const one = agent(id, name, { createdAt: at, updatedAt: at });
  new AgentRepo(pc.h.db).save(one);
  pc.h.org.add(one);
}

const send = (pc: Device, chat: string, authorId: string, body: string, clientId?: string) =>
  pc.h.chats.send({ conversationId: chat, authorId, authorKind: 'human', body, ...(clientId ? { clientId } : {}) });

/** The company's CEO PC (ORENDA) and the employee's PC from before, as they stood before this release. */
function before() {
  const world = new World();
  const c = device(world, 'dev_orenda', { key: 'key_orenda', owner: 'Thomas Breitenbaum', at: T });
  c.h.db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at, joined_at) VALUES (?, 'Alex Doe', 'Sales', 'active', '{}', ?, ?, ?)`, [ALEX, T, T, T]);
  hire(c, 'ag_olga', 'Olga', T);
  c.numbers.users(); // the person and the agent take their numbers
  c.repo.upsert(record('dev_alex', { publicKey: 'key_alex', personId: ALEX, pairedAt: T + 1_000, status: 'offline' }));
  c.h.chats.create({ id: SHARED, title: 'Shared', agentIds: ['ag_olga'], people: [ALEX], createdBy: 'human' });
  send(c, SHARED, 'human', 'Hallo Alex', 'msg_shared0000000001');
  send(c, SHARED, ALEX, 'Hallo Thomas', 'msg_shared0000000002');


  const e = device(world, 'dev_alex', { key: 'key_alex', owner: 'Alex', at: T });
  e.h.db.run(`INSERT INTO people (id, name, title, status, scopes, created_at, updated_at, joined_at) VALUES ('per_phone0001', 'Alex Doe', '', 'active', '{}', ?, ?, ?)`, [T - 5_000, T - 5_000, T - 5_000]);
  hire(e, 'ag_martin', 'Martin', T - 10_000);
  hire(e, 'ag_lena', 'Lena', T - 9_000);
  hire(e, 'ag_olga', 'Olga', T); // the company's agent, as the old sync brought it
  new KvRepo(e.h.db).set('sync.origin', 'agents/ag_olga', 'dev_orenda', T);
  e.numbers.users();
  e.repo.upsert(record('dev_note', { publicKey: 'key_note', joinedAs: 'ceo', pairedAt: T - 8_000, status: 'offline' })); // its own CEO notebook
  e.repo.upsert(record('dev_phone1', { kind: 'phone', role: 'client', publicKey: 'key_phone1', pairedAt: T - 7_000, status: 'offline' }));
  e.repo.upsert(record('dev_orenda', { publicKey: 'key_orenda', joinedAs: 'employee', pairedAt: T + 1_000 })); // the employer's PC: no number here
  // The company's chat in the person's terms (the old sync's people/perspective.ts): the CEO is 'owner', the person 'human'.
  e.h.chats.create({ id: SHARED, title: 'Shared', agentIds: ['ag_olga'], createdBy: 'human' });
  e.h.db.run(`UPDATE conversations SET created_by = 'owner' WHERE id = ?`, [SHARED]);
  e.h.db.run(`INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at) VALUES (?, 'owner', 'human', 'owner', 0, ?)`, [SHARED, T]);
  new KvRepo(e.h.db).set('sync.origin', `conversations/${SHARED}`, 'dev_orenda', T);
  // It is from before chats had references: each PC derives the same one for it (migration 159).
  for (const pc of [c, e]) pc.h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [chatRefOf(SHARED, pc.h.chats.get(SHARED)!.createdAt), SHARED]);
  send(e, SHARED, 'owner', 'Hallo Alex', 'msg_shared0000000001');
  send(e, SHARED, 'human', 'Hallo Thomas', 'msg_shared0000000002');
  const own = e.h.chats.create({ title: 'Own', agentIds: ['ag_martin'], createdBy: 'human' }); // stamped under its own lists
  send(e, own.id, 'human', 'Mein eigenes');
  // The CEO's own chat under the same stamp (both devices were user 1 on device 1 of their own lists): what P6 feared.
  const ceoOnly = c.h.chats.create({ id: own.id, title: 'CEO only', agentIds: ['ag_olga'], createdBy: 'human' });
  c.numbers.atLeast(own.id as Stamp); // the CEO PC's own counter handed it out
  return { world, c, e, ceoOnly, own };
}

test('an employee\'s PC from before switches at its first link: the company\'s lists, its own numbers above them, its stamps re-stamped – nothing lost, no two things under one id', async (t) => {
  const { world, c, e, ceoOnly, own } = before();
  t.after(() => { c.stop(); e.stop(); });
  assert.equal(ceoOnly.id, own.id, `before: two different chats under one stamp (${own.id}) – why stamps waited`);
  assert.deepEqual(e.numbers.self(), { user: 1, device: 1 }, 'before: a company of its own');
  assert.equal(e.core.peer('dev_orenda'), undefined, 'the employer\'s PC has no number here yet');
  new AccountRepo(e.h.db).save(row('acc_mine', { provider: 'codex', auth: 'cli', thisPcOnly: true, onlyFor: { ref: 'human', at: 5 } }));
  const tables = ['conversations', 'messages', 'members', 'agents', 'people', 'tasks'];
  const kept = new Map(tables.map((table) => [table, rowsOf(e.h.db, table)]));

  e.core.online('dev_orenda'); // the employer's PC came online: the switch first, then the link-up
  c.core.online('dev_alex');
  await quiet(world);

  const alex = c.numbers.userOf(ALEX)!.n;
  const mine = c.numbers.deviceByKey('key_alex')!.n;
  assert.deepEqual(e.numbers.self(), { user: alex, device: mine }, 'the person\'s user and the number the company gave this PC');
  assert.deepEqual(new AccountRepo(e.h.db).get('acc_mine')?.onlyFor, { ref: ALEX, at: 5 }, 'their plan login is theirs in the company, not its founder\'s (company/joined.ts)');
  for (const user of c.numbers.users().filter((entry) => entry.status !== 'removed')) assert.equal(e.numbers.user(user.n)?.ref, user.ref, `user ${user.n} is the same on both`);
  const top = Math.max(...[ALEX, 'ag_olga', 'human'].map((ref) => c.numbers.userOf(ref)!.n));
  for (const ref of ['ag_martin', 'ag_lena', 'per_phone0001']) assert.ok(e.numbers.userOf(ref)!.n > top, `${ref} moved above the company's numbers`);
  for (const pc of [c, e]) {
    const users = pc.numbers.users().map((user) => user.n);
    assert.equal(new Set(users).size, users.length, `${pc.id}: one user per number`);
    const devices = pc.numbers.devices({ withRemoved: true }).map((entry) => entry.n);
    assert.equal(new Set(devices).size, devices.length, `${pc.id}: one device per number`);
  }
  assert.equal(c.numbers.userOf('ag_martin')?.n, e.numbers.userOf('ag_martin')?.n, 'the person\'s own agents are users of the company, the same number on both');

  // No two things under one id: the chat it stamped before is re-stamped; the CEO's chat of that stamp never reaches it.
  const ownNow = e.h.db.get<{ id: string }>(`SELECT id FROM conversations WHERE title = 'Own'`)!.id;
  assert.equal(ownNow, `${alex}.${mine}.${own.id.split('.')[2]}`, 'its chat took its new numbers, its counter kept');
  assert.equal(e.h.chats.get(ceoOnly.id), undefined, 'the CEO\'s chat with the old stamp is not the person\'s');
  assert.equal(c.h.db.get(`SELECT 1 FROM conversations WHERE title = 'Own'`), undefined, 'the person\'s own chat stays on their PC');
  assert.equal(c.h.chats.get(ceoOnly.id)?.title, 'CEO only');

  // Nothing lost: every row of the employee's PC is there – the re-stamped chat under its new id, its lines pointing at it.
  for (const table of tables) {
    const now = rowsOf(e.h.db, table);
    for (const [key, row] of kept.get(table)!) {
      const moved = key.replaceAll(own.id, ownNow);
      assert.ok(now.has(key) || now.has(moved), `${table} ${key} is still there`);
      if (table === 'messages') assert.equal(JSON.parse(now.get(key) ?? now.get(moved)!).body, JSON.parse(row).body, `${table} ${key}: the same line`);
    }
  }
  for (const [kind, key] of [['conversations', ownNow], ['agents', 'ag_martin']]) {
    assert.ok(e.h.db.get('SELECT 1 FROM feed WHERE kind = ? AND id = ?', [kind, key]), `the line of ${key} in the change list moved with its numbers`);
  }

  // Each link is one company's: by the numbers list, access by user. The CEO PC's own link-up, refused while the employee's
  // PC had not switched, starts again as soon as the switched PC's link-up reaches it (lists.ts linkBack) – not after its
  // pause (PACE.link, a second and more), which a line the CEO writes meanwhile would wait for.
  assert.deepEqual([e.core.peer('dev_orenda')?.user.role, c.core.peer('dev_alex')?.user.ref], ['ceo', ALEX]);
  assert.ok(new KvRepo(e.h.db).get('sync.pos', 'dev_orenda'), 'the employee\'s PC pulled from the CEO PC');
  assert.ok(new KvRepo(c.h.db).get('sync.pos', 'dev_alex'), 'and the CEO PC from it, at once');
  assert.equal(linkOf(c.repo.get('dev_note'))?.kind, 'employee', 'the person\'s notebook came with the lists: the person\'s PC on the CEO\'s, never one of the CEO\'s own');
  assert.equal(c.repo.get('dev_note')?.personId, ALEX);
  assert.equal(linkOf(e.repo.get('dev_note'))?.kind, 'ceo', 'on the person\'s PC: one of their own');
});

test('after the switch the person sees exactly their part, in their own terms; the CEO and the person\'s agents are named on the other side', async (t) => {
  const { world, c, e } = before();
  t.after(() => { c.stop(); e.stop(); });
  e.core.online('dev_orenda');
  c.core.online('dev_alex');
  await quiet(world);
  const alex = c.numbers.userOf(ALEX)!.n;

  // Names (the users list carries them): the CEO on the person's PC, the person's agents on the CEO's.
  assert.deepEqual([e.numbers.user(1)?.name, e.numbers.user(1)?.role], ['Thomas Breitenbaum', 'ceo'], 'the CEO by name, not "CEO"');
  assert.deepEqual([e.numbers.user(alex)?.name, e.numbers.user(alex)?.role], ['Alex', 'member'], 'its own user: the person');
  const martin = c.numbers.userOf('ag_martin');
  assert.deepEqual([martin?.name, martin?.kind, martin?.status], ['Martin', 'ai', 'active'], 'the person\'s agent by name on the CEO\'s PC, not a removed id');

  // The person's terms both ways: the CEO's new line is 'owner' there, the person's own line is the person here.
  send(c, SHARED, 'human', 'Wie weit bist du?');
  await quiet(world);
  const there = e.h.db.get<{ author_id: string }>(`SELECT author_id FROM messages WHERE body = 'Wie weit bist du?'`);
  assert.equal(there?.author_id, 'owner', 'the CEO is the owner on the person\'s PC');
  send(e, SHARED, 'human', 'Fast fertig');
  await quiet(world);
  assert.equal(c.h.db.get<{ author_id: string }>(`SELECT author_id FROM messages WHERE body = 'Fast fertig'`)?.author_id, ALEX, 'the person\'s line is theirs on the CEO\'s PC');

  // New things with stamps on both sides meet under two ids: a chat the person starts with a company agent goes to the
  // company; a chat the CEO starts with the person reaches their PC.
  const started = e.h.chats.create({ title: 'Frage an Olga', agentIds: ['ag_olga'], createdBy: 'human' });
  const forAlex = c.h.chats.create({ title: 'Für Alex', agentIds: [], people: [ALEX], createdBy: 'human' });
  await quiet(world);
  assert.notEqual(started.id, forAlex.id);
  assert.ok(started.id.startsWith(`${alex}.${c.numbers.deviceByKey('key_alex')!.n}.`), `the person's chat is stamped as theirs on their device (${started.id}), not as the CEO's`);
  assert.equal(c.h.chats.get(started.id)?.title, 'Frage an Olga', 'the person\'s chat with the company\'s agent reached the company');
  assert.equal(e.h.chats.get(forAlex.id)?.title, 'Für Alex', 'the CEO\'s chat with the person reached their PC');
  assert.equal(e.h.db.get<{ created_by: string }>('SELECT created_by FROM conversations WHERE id = ?', [forAlex.id])?.created_by, 'owner');
  assert.equal(e.h.db.get(`SELECT 1 FROM conversations WHERE title = 'CEO only'`), undefined, 'never the company\'s private chats');
  assert.equal(c.h.db.get(`SELECT 1 FROM messages WHERE body = 'Mein eigenes'`), undefined, 'never the person\'s own work');
});

test('a member\'s device cannot place the company\'s CEO PC: a join answer from a device that may not place this one is not taken', async (t) => {
  const { world, c, e } = before();
  t.after(() => { c.stop(); e.stop(); });
  e.core.online('dev_orenda');
  c.core.online('dev_alex');
  await quiet(world);
  const lists = { users: e.numbers.users(), devices: e.numbers.devices({ withRemoved: true }) };
  // The member's PC answers the CEO PC's lists with a forged join (as if the CEO PC were its own) – the CEO PC keeps its place.
  e.handlers.set('sync.lists', async () => ({ ...lists, me: { user: e.numbers.self()!.user, device: c.numbers.self()!.device } }));
  c.core.online('dev_alex');
  await quiet(world);
  assert.deepEqual(c.numbers.self(), { user: 1, device: 1 }, 'still the CEO\'s device 1');
});
