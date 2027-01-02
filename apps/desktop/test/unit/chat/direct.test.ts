// B-050 K1: the default 1:1 per pair (runtime/chat/direct.ts) – found when marked (archived too), adopted
// from an older chat of exactly the two that names no topic, else created for any kinds (owner, person,
// agent; two agents without a human); the mark stays with its pair while both are members and ends when
// one leaves; B-078 D7: nobody joins it. Also chats.direct over RPC (opening an archived one brings it back).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { findDirect, findOrCreateDirect, isDirect } from '../../../src/runtime/chat/direct.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

const ANNA = 'per_anna000000';
const BEN = 'per_ben0000000';

function setup() {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  for (const [id, name] of [[ANNA, 'Anna Berg'], [BEN, 'Ben Ott']]) {
    h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)`, [id, name]);
  }
  return h;
}

const memberIds = (h: ReturnType<typeof harness>, id: string) => h.chats.members(id).map((m) => m.memberId).sort();

test('owner and agent: created once, untitled and marked; found again in either order', () => {
  const h = setup();
  const id = findOrCreateDirect(h.services, 'human', 'ag_tom');
  const chat = h.chats.get(id)!;
  assert.equal(isDirect(chat), true);
  assert.equal(chat.title, '');
  assert.equal(chat.titleNamed, false);
  assert.deepEqual(h.chats.members(id).map((m) => [m.memberId, m.role]), [['human', 'owner'], ['ag_tom', 'lead']]);
  assert.equal(findOrCreateDirect(h.services, 'human', 'ag_tom'), id);
  assert.equal(findOrCreateDirect(h.services, 'ag_tom', 'human'), id);
  assert.equal(findDirect(h.services, 'ag_tom', 'human'), id);
  assert.equal(h.chats.list({ includeHidden: true }).length, 1);
});

test('never adopts a chat named after a topic, a hidden, app-owned, archived or three-member chat', () => {
  const h = setup();
  const named = h.chats.create({ title: 'Video editing', agentIds: ['ag_tom'], createdBy: 'human' });
  const hidden = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', settings: { hiddenFromList: true } });
  const system = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', settings: { system: 'inbox' } });
  const archived = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  h.chats.archive(archived.id);
  const group = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human' });
  const left = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: 'human' });
  h.chats.setMembers(left.id, { remove: ['ag_lea'] }, 'human'); // a pair again now, unnamed: adoptable
  const others = [named, hidden, system, archived, group];
  const id = findOrCreateDirect(h.services, 'human', 'ag_tom');
  assert.equal(id, left.id);
  for (const chat of others) assert.equal(isDirect(h.chats.get(chat.id)!), false, chat.id);
  const chats = h.chats.list({ includeHidden: true }).length;
  h.chats.archive(left.id);
  assert.equal(findOrCreateDirect(h.services, 'human', 'ag_tom'), left.id, 'archiving only hides the default 1:1: it stays the pair\'s one');
  assert.equal(h.chats.get(left.id)!.archivedAt !== undefined, true, 'finding it never unarchives it');
  assert.equal(h.chats.list({ includeHidden: true }).length, chats, 'no second default 1:1');
});

test('chats.create with one member and no title: a new untitled chat beside the default 1:1, never the 1:1 itself (regression 12.11.2026)', async (t) => {
  const f = rpcFixture({ table: createHandlerTable() });
  t.after(f.cleanup);
  f.org.add(agent('ag_tom', 'Tom'));
  const owner = new TestClient(f.server, OWNER);
  const direct = await owner.call<ConversationSummary>('chats.direct', { memberId: 'ag_tom' });
  const first = await owner.call<{ id: string }>('chats.create', { agentIds: ['ag_tom'] }); // what the new-chat dialog sends without a topic
  const second = await owner.call<{ id: string }>('chats.create', { agentIds: ['ag_tom'] });
  assert.equal(new Set([direct.id, first.id, second.id]).size, 3, 'each "Start chat" makes its own chat');
  for (const id of [first.id, second.id]) {
    const chat = f.chats.get(id)!;
    assert.equal(chat.title, '', 'untitled: each viewer sees the other member\'s name until the first message names it');
    assert.equal(isDirect(chat), false, 'not marked as the default 1:1');
    assert.deepEqual(f.chats.members(id).map((m) => m.memberId).sort(), ['ag_tom', 'human']);
  }
  assert.equal((await owner.call<ConversationSummary>('chats.direct', { memberId: 'ag_tom' })).id, direct.id, '"Message" still opens the same 1:1');
});
