// When a member becomes a CEO the same agent chat must reopen, including its lines and read position.
// Owns: synthetic PCs and their rows. Never: real company data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { joinToday, link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';
import { findDirect, findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { ownChats } from '../../../src/runtime/chat/own-pair.ts';
import { directIn, directOut } from '../../../src/runtime/devices/sync/member-direct.ts';
import { wireOf } from '../../../src/runtime/devices/sync/serve.ts';
import { deviceKey, noteGift } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { settleAll } from '../../../src/runtime/company/rows.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import type { Agent } from '../../../src/shared/model/org.ts';

const MIRA = 'ag_mira';
const LENA = 'per_lena000001';

async function pair() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const e = makePc(net, 'dev_e');
  for (const pc of [a, e]) {
    const repo = new AgentRepo(pc.h.db);
    Object.assign(pc.h.org, {
      get: (id: string) => repo.get(id),
      require: (id: string) => { const found = repo.get(id); if (!found) throw new Error('missing agent'); return found; },
      list: () => repo.list(),
      add: (one: Agent) => { repo.save(one); return one; },
    });
  }
  a.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, 'Lena', 'active', 0, 0)", [LENA]);
  a.h.org.add(agent(MIRA, 'Mira', { createdAt: a.h.clock.now() - 20_000 }));
  joinToday(a, e, LENA);
  relink(net);
  await settle();
  const promote = async () => {
    const lists = createNumbers({ db: e.h.db, clock: e.h.clock, stampIds: true });
    const hers = { ...net.member(LENA), role: 'ceo' as const };
    net.users.set(hers.n, hers);
    for (const pc of [a, e]) {
      pc.numbers.know({ list: 'users', entry: hers });
      pc.h.db.run('UPDATE people SET scopes = ? WHERE id = ?', [JSON.stringify({ role: 'ceo' }), LENA]);
    }
    lists.put({ list: 'users', entry: hers });
    settleAll(e.h.db, lists);
    link(a, e);
    relink(net);
    await settle();
  };
  return { net, a, e, promote };
}

function state(pc: Pc, id: string) {
  const { chats } = pc.h;
  const chat = chats.get(id)!;
  return {
    ref: chat.chatRef, author: chat.createdBy, pair: chat.settings.directPair,
    members: chats.members(id).filter((m) => m.kind === 'human' && !m.leftAt).map((m) => [m.memberId, m.readSeq]),
    lines: chats.messages(id).slice(0, 3).map((m) => [m.id, m.seq, m.authorId, m.body, m.mentions]),
  };
}

for (const start of ['here', 'there'] as const) {
  test('a member who becomes CEO keeps their earlier direct with its read position: started ' + start, async () => {
    const { net, a, e, promote } = await pair();
    const his = findOrCreateDirect(a.h.services, 'human', MIRA);
    const id = start === 'here' ? findOrCreateDirect(e.h.services, 'human', MIRA) : findOrCreateDirect(a.h.services, MIRA, LENA);
    await settle();
    assert.ok(a.h.chats.get(id) && e.h.chats.get(id), 'both have the direct');
    const sent = e.h.chats.send({ conversationId: id, authorId: 'human', body: 'Hello Mira' });
    await settle();
    assert.ok(a.h.chats.messages(id).some((m) => m.id === sent.id), 'the question arrived');
    const reply = (body: string) => a.h.chats.send({ conversationId: id, authorId: MIRA, body, mentions: [LENA] });
    const one = reply('Hello Lena');
    reply('Still unread');
    await settle();
    const cursor = e.h.chats.messages(id).find((m) => m.id === one.id)!.seq;
    e.h.chats.markRead(id, 'human', cursor);
    await settle();
    const before = [state(a, id), state(e, id)];
    assert.deepEqual(before.map((x) => x.members), [[[LENA, 1]], [['human', 2]]]);
    assert.equal(before[0]!.ref, before[1]!.ref);
    const check = () => {
      for (const pc of [a, e]) {
        const own = ownChats(pc.h.services)!;
        assert.equal(own.inChat(id), LENA, pc.id);
        assert.equal(own.inChat(his), 'human', pc.id);
        assert.equal(own.theirs(id), pc === a);
        assert.equal(own.theirs(his), pc === e);
        assert.equal(findDirect(pc.h.services, 'human', MIRA), pc === a ? his : id);
      }
      assert.equal(findDirect(a.h.services, MIRA, LENA), id);
      assert.deepEqual([state(a, id), state(e, id)], before);
    };
    await promote();
    check();
    a.h.chats.update(id, { title: 'After' }, MIRA);
    await settle();
    assert.equal(e.h.chats.get(id)?.title, 'After');
    check();
    e.h.chats.update(id, { title: 'Still hers' }, MIRA);
    await settle();
    assert.equal(a.h.chats.get(id)?.title, 'Still hers');
    check();
    const versions = () => [a, e].map((pc) => pc.sync.core.feed.get('conversations', id));
    const saved = versions();
    e.restart();
    relink(net);
    await settle();
    check();
    assert.deepEqual(versions(), saved, 'no new version on reconnect');
    assert.equal(findOrCreateDirect(e.h.services, 'human', MIRA), id);
    assert.equal(findOrCreateDirect(a.h.services, 'human', MIRA), his);
    e.h.chats.send({ conversationId: id, authorId: 'human', body: 'More' });
    await settle();
    assert.equal(a.h.chats.messages(id).at(-1)?.authorId, LENA);
    const last = reply('More for Lena');
    await settle();
    const received = e.h.chats.messages(id).at(-1)!;
    assert.equal(received.id, last.id);
    assert.deepEqual(received.mentions, ['human']);
  });
}

test('a fresh PC recognizes the owner and old lines whichever PC sends the direct first', async () => {
  const { net, a, e, promote } = await pair();
  const id = findOrCreateDirect(a.h.services, MIRA, LENA);
  await settle();
  const line = e.h.chats.send({ conversationId: id, authorId: 'human', body: 'Hello Mira' });
  await settle();
  await promote();
  const his = makePc(net, 'dev_his', { user: a.device.user });
  const hers = makePc(net, 'dev_hers', { user: e.device.user });
  link(e, his);
  link(a, hers);
  await settle();
  const check = (renamed: boolean) => {
    for (const pc of [his, hers]) {
      assert.equal(ownChats(pc.h.services)?.inChat(id), LENA, pc.id);
      assert.equal(findDirect(pc.h.services, MIRA, 'human', false, LENA), id);
      assert.equal(findDirect(pc.h.services, MIRA, 'human'), pc === hers ? id : undefined);
      assert.deepEqual(state(pc, id).members.map(([seat]) => seat), ['human']);
      const lines = pc.h.chats.messages(id);
      assert.deepEqual(lines.filter((m) => m.kind !== 'status').map((m) => [m.id, m.authorId]), [[line.id, 'human']]);
      if (renamed) {
        assert.equal(pc.h.chats.get(id)?.title, 'After');
        assert.equal(lines.at(-1)?.meta?.status?.type, 'renamed');
      }
    }
  };
  check(false);
  link(a, his);
  link(e, hers);
  a.h.chats.update(id, { title: 'After' }, MIRA);
  await settle();
  check(true);
});

test('only the old pair is translated, not a group, a meeting, a replacement chat or another owner', async () => {
  const { a, e, promote } = await pair();
  const id = findOrCreateDirect(a.h.services, MIRA, LENA);
  await settle();
  await promote();
  const chat = async (pc: Pc) => (await wireOf(pc.sync.core, pc.sync.core.feed.get('conversations', id)!))!;
  const there = await chat(a);
  const here = await chat(e);
  const incoming = (patch: Record<string, unknown>) => {
    const wire = { ...there, s: { ...there.s, ...patch } };
    return directIn(e.h.db, wire, LENA, e.device) === wire;
  };
  assert.equal(incoming({}), false);
  assert.ok(incoming({ members: [...there.s!.members as unknown[], { member_id: 'human', kind: 'human' }] }));
  assert.ok(incoming({ members: [...there.s!.members as unknown[], { member_id: 'ag_other', kind: 'agent', left_at: 1 }] }));
  for (const extra of [{ meeting: 'restricted' }, { room: true }, { system: true }, { ownOf: 'human' }]) {
    assert.ok(incoming({ settings: JSON.stringify({ direct: true, directPair: [MIRA, LENA], ...extra }) }));
  }
  assert.ok(incoming({ chat_ref: 'a different chat' }));
  assert.ok(incoming({ created_at: 1 }));
  const outgoing = () => directOut(e.h.db, here, LENA, e.device);
  assert.equal(JSON.parse(String(outgoing().s!.settings)).ownOf, LENA, 'a new PC can tell whose direct it is');
  assert.equal(e.h.chats.get(id)?.settings.ownOf, undefined, 'the wire mark is not a local edit');
  for (const patch of [{ chat_ref: 'a different chat' }, { created_at: 1 }, {
    settings: JSON.stringify({ direct: true }),
    members: [{ kind: 'human', member_id: 'human' }, { kind: 'agent', member_id: 'ag_other' }],
  }]) {
    const stale = { ...here, s: { ...here.s, ...patch } };
    assert.equal(directOut(e.h.db, stale, LENA, e.device), stale);
  }
  noteGift(e.h.db, deviceKey(e.device), { from: 'per_other00001' }, e.h.clock.now());
  assert.equal(outgoing(), here, 'after a transfer the origin is no proof');
});
