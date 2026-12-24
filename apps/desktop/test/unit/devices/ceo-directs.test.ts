// Two CEOs of one company are both `human` on their own PCs: their own chats with the same agent stay two chats, each found
// and opened by its own CEO only, while the agent answers in both from the PC it runs on.
// Owns: whose chat with an agent is whose across PCs (chat/own-pair.ts, chat/direct.ts) – new ones by their mark, old ones by
// their id –, whom an answer there is told, and what a CEO's phone takes (devices/sync/phone-chats.ts).
// Never: a real agent, phone or window; what a call of the open window gets is ceo-chats-door.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { findDirect, findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { ownChats } from '../../../src/runtime/chat/own-pair.ts';
import { asPerson } from '../../../src/runtime/devices/sync/employee.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { ASSIGNED, deviceKey, noteGift } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import type { Page } from '../../../src/runtime/devices/sync/pull.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, type Pc, record, settle } from './sync-net.ts';

const LENA = 'per_lena000001';
const AGENT = 'ag_office';
const PAIR: ConversationSettings = { direct: true, directPair: [AGENT, 'human'] };

function company(t: TestContext, twoCEOs = true) {
  const net = new Net();
  if (twoCEOs) net.users.set(2, { n: 2, kind: 'human', name: 'Lena', role: 'ceo', ref: LENA, status: 'active' });
  t.after(async () => {
    await settle();
    for (const pc of net.pcs.values()) {
      pc.detach();
      pc.h.db.close();
    }
  });
  /** A PC of user 1 (the first CEO) or 2 (Lena); the agent runs on `dev_host`. */
  const make = (id: string, user: number) => {
    const pc = makePc(net, id, { user });
    const { db, clock, org } = pc.h;
    if (twoCEOs) {
      db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at)
              VALUES (?, 'Lena', 'active', '{"spaces":"all","role":"ceo"}', 0, 0)`, [LENA]);
    }
    const row = agent(AGENT, 'Otto', { deviceId: 'dev_host', createdAt: clock.now() - 20_000 });
    new AgentRepo(db).save(row);
    org.add(row);
    return pc;
  };
  return { net, make };
}

const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };
const open = (pc: Pc) => findOrCreateDirect(pc.h.services, 'human', AGENT);
const find = (pc: Pc) => findDirect(pc.h.services, 'human', AGENT);
const ownOf = (pc: Pc, id: string) => pc.h.chats.get(id)?.settings.ownOf;
const lines = (pc: Pc, id: string) => pc.h.chats.messages(id).filter((m) => m.kind === 'text').map((m) => [m.authorId, m.body]);
function say(pc: Pc, conversationId: string, body: string, by = 'human'): void {
  pc.h.clock.advance(1000);
  pc.h.chats.send({ conversationId, authorId: by, authorKind: by === 'human' ? 'human' : 'agent', body });
}

test('two CEOs open the same agent while apart: after sync each finds their own chat, and the agent answers in both', async (t) => {
  const { net, make } = company(t);
  const [host, other, lena, laptop] = [make('dev_host', 1), make('dev_other', 1), make('dev_lena', 2), make('dev_laptop', 2)];
  const all = [host, other, lena, laptop];
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) link(a, b);
  await settled();
  for (const a of [host, other]) for (const b of [lena, laptop]) net.part(a, b);

  const his = open(host);
  say(host, his, 'Check the order');
  lena.h.clock.advance(60_000);
  const hers = open(lena); // the newer one, which every PC would have taken for its own
  say(lena, hers, 'Check the invoice');
  await settled();
  for (const a of [host, other]) for (const b of [lena, laptop]) {
    net.together(a, b);
    a.sync.core.online(b.id);
    b.sync.core.online(a.id);
  }
  await settled();

  assert.notEqual(his, hers);
  for (const pc of [host, other]) assert.deepEqual([find(pc), open(pc)], [his, his], pc.id);
  for (const pc of [lena, laptop]) assert.deepEqual([find(pc), open(pc)], [hers, hers], pc.id);
  for (const pc of all) {
    assert.deepEqual([ownOf(pc, his), ownOf(pc, hers)], ['human', LENA], pc.id);
    for (const id of [his, hers]) assert.deepEqual(pc.h.chats.members(id).map((m) => m.memberId).sort(), [AGENT, 'human'], pc.id);
    assert.deepEqual([lines(pc, his), lines(pc, hers)], [[['human', 'Check the order']], [['human', 'Check the invoice']]], pc.id);
  }

  host.h.clock.advance(62_000);
  say(host, hers, 'Invoice checked', AGENT); // the agent runs on the first CEO's PC
  await settled();
  for (const pc of [lena, laptop]) assert.deepEqual(lines(pc, hers).at(-1), [AGENT, 'Invoice checked'], pc.id);
  for (const pc of all) assert.deepEqual(lines(pc, his), [['human', 'Check the order']], pc.id);
});

test('her line wakes the agent on the first CEO\'s PC; its answer is told to her there, not to him', async (t) => {
  const { make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  link(host, lena);
  await settled();
  const his = open(host);
  const hers = open(lena);
  say(lena, hers, 'Check the invoice');
  await settled();
  const woken = (pc: Pc) => pc.h.wakes.list(AGENT).filter((wake) => wake.reason === 'message').map((wake) => wake.conversationId);
  assert.deepEqual([woken(host), woken(lena)], [[hers], []]);

  say(host, his, 'The order is fine', AGENT);
  say(host, hers, 'The invoice is fine', AGENT);
  assert.deepEqual(host.h.notified.map((notice) => notice.conversationId), [his]);
  assert.deepEqual(host.h.of('person.notice').map((notice) => [notice.personId, notice.conversationId]), [[LENA, hers]]);

  host.h.chats.update(hers, { settings: { notifications: 'off' } }, 'human');
  say(host, hers, 'One more thing', AGENT);
  assert.equal(host.h.of('person.notice').length, 1, 'muted: nothing more is told');
});

test('chats from before the mark belong to the CEO on whose PC they were made', async (t) => {
  const { make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)]; // devices 1 and 2
  host.h.chats.create({ id: '1.1.7', agentIds: [AGENT], createdBy: 'human', settings: PAIR });
  lena.h.clock.advance(60_000);
  lena.h.chats.create({ id: '2.2.7', agentIds: [AGENT], createdBy: 'human', settings: PAIR });
  link(host, lena);
  await settled();
  for (const pc of [host, lena]) assert.ok(pc.h.chats.get('1.1.7') && pc.h.chats.get('2.2.7'), `${pc.id} holds both`);
  assert.deepEqual([find(host), open(host)], ['1.1.7', '1.1.7']);
  assert.deepEqual([find(lena), open(lena)], ['2.2.7', '2.2.7']);
});

test('an old chat nobody can be named for stays the first CEO\'s, and she gets a new one of her own', async (t) => {
  const { make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  host.h.chats.create({ id: '1.9.7', agentIds: [AGENT], createdBy: 'human', settings: PAIR }); // no device 9 in the company's list
  link(host, lena);
  await settled();
  assert.deepEqual([find(host), open(host)], ['1.9.7', '1.9.7']);
  assert.equal(ownOf(host, '1.9.7'), undefined, 'a guess is not written down');
  assert.equal(find(lena), undefined);
  const fresh = open(lena);
  assert.notEqual(fresh, '1.9.7');
  assert.equal(ownOf(lena, fresh), LENA);
  await settled();
  assert.equal(find(host), '1.9.7');
});

test('an untitled chat becomes the default of the CEO it certainly is of, never of the other', async (t) => {
  const { make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  lena.h.chats.create({ id: '2.2.7', agentIds: [AGENT], createdBy: 'human' });
  lena.h.db.run('UPDATE conversations SET title_named = 0'); // create takes a given id for a task's room, which counts as named
  link(host, lena);
  await settled();
  assert.equal(host.h.db.get<{ named: number }>('SELECT title_named AS named FROM conversations WHERE id = ?', ['2.2.7'])?.named, 0, 'he holds it as one he could adopt');
  const his = open(host);
  assert.notEqual(his, '2.2.7');
  assert.equal(open(lena), '2.2.7');
  assert.deepEqual([ownOf(lena, '2.2.7'), ownOf(host, his)], [LENA, 'human']);
});

test('a PC that went to the other CEO: what was made on it before is nobody\'s for certain, later chats are hers', (t) => {
  const { make } = company(t);
  const [host, moved] = [make('dev_host', 1), make('dev_moved', 2)]; // device 2 was the first CEO's before
  host.numbers.know({ list: 'devices', entry: moved.device });
  const { db } = host.h;
  const members = [{ memberId: 'human', kind: 'human' }, { memberId: AGENT, kind: 'agent' }] as const;
  const whose = (createdAt: number) => ownChats(host.h.services)!.of({ id: '1.2.7', createdBy: 'human', createdAt, settings: {} }, members);
  assert.equal(whose(4999), LENA, 'control: a PC that was always hers');
  noteGift(db, deviceKey(moved.device), { from: 'human' }, 5000);
  new Feed(db, () => 5000).put(ASSIGNED, deviceKey(moved.device), { l: 1, at: 5000, by: '1' });
  assert.deepEqual([whose(4999), whose(5000)], [undefined, LENA]);
});

test('an old chat\'s id names a CEO only where nothing speaks against it', (t) => {
  const { net, make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)]; // devices 1 and 2
  host.numbers.know({ list: 'devices', entry: lena.device });
  host.numbers.know({ list: 'users', entry: { ...net.users.get(2)!, addedAt: 5000 } });
  const members = [{ memberId: 'human', kind: 'human' }, { memberId: AGENT, kind: 'agent' }] as const;
  const whose = (id: string, createdBy: string, createdAt: number, settings: ConversationSettings = {}) =>
    ownChats(host.h.services)!.of({ id, createdBy, createdAt, settings }, members);
  assert.deepEqual([whose('2.2.7', 'human', 6000), whose('2.2.7', AGENT, 6000)], [LENA, undefined], 'an agent on her PC may write to either CEO');
  assert.deepEqual([whose('1.1.7', AGENT, 4999), whose('1.1.7', AGENT, 5000)], ['human', undefined], 'an agent on his: only he was there before she came');
  assert.deepEqual([whose('1.1.7', 'human', 6000), whose('1.1.7', AGENT, 6000, { direct: true })], ['human', 'human']);
  assert.equal(whose('ch_old', 'human', 1), 'human', 'from before the numbers');

  noteGift(host.h.db, deviceKey(lena.device), { from: 'human' }, 5000); // this PC has not heard yet when it was given
  assert.deepEqual([whose('2.2.7', 'human', 6000), whose('ch_old', 'human', 1)], [undefined, undefined]);
});

test('on an employee\'s PC and back the mark still names the same CEO', () => {
  const mapped = (ownOf: string, toPerson: boolean): unknown => {
    const unit = { t: 'conversations', id: '1.1.7', row: { settings: JSON.stringify({ ownOf }) } } as unknown as Parameters<typeof asPerson>[0];
    return (JSON.parse(String(asPerson(unit, 'per_ben0000001', toPerson).row!.settings)) as ConversationSettings).ownOf;
  };
  assert.deepEqual([mapped('human', true), mapped(LENA, true)], ['owner', LENA], '`human` is the employee there');
  assert.deepEqual([mapped('owner', false), mapped(LENA, false)], ['human', LENA]);
});

test('groups, voice rooms, the app\'s own chats and two agents are nobody\'s own', (t) => {
  const { make } = company(t);
  const lena = make('dev_lena', 2);
  const human = { memberId: 'human', kind: 'human' } as const;
  const [otto, mara] = [AGENT, 'ag_mara'].map((memberId) => ({ memberId, kind: 'agent' }) as const);
  const own = ownChats(lena.h.services)!;
  const others = (settings: ConversationSettings, members: Parameters<typeof own.others>[1]) =>
    own.others({ id: 'ch_old', createdBy: 'human', createdAt: 1, settings: { ownOf: 'human', ...settings } }, members);
  assert.equal(others({}, [human, otto]), true, 'control: his own chat with one agent');
  assert.equal(others({}, [human, otto, mara]), false, 'a group');
  assert.equal(others({ room: true }, [human, otto]), false, 'a voice room');
  assert.equal(others({ system: 'customize' }, [human, otto]), false, 'the app\'s own');
  assert.equal(others({}, [otto, mara]), false, 'two agents');
});

test('one CEO: an untitled pair is still adopted, stays the default when archived, and carries no mark', (t) => {
  const { make } = company(t, false);
  const pc = make('dev_host', 1);
  const { id } = pc.h.chats.create({ agentIds: [AGENT], createdBy: 'human' });
  assert.equal(find(pc), undefined);
  assert.equal(open(pc), id);
  assert.deepEqual(pc.h.chats.get(id)?.settings.directPair, [AGENT, 'human']);
  pc.h.chats.archive(id);
  assert.deepEqual([find(pc), open(pc)], [id, id]);
  assert.equal(ownOf(pc, id), undefined);
});

/** A phone of `user`, known to `pc`. */
function phoneAt(net: Net, pc: Pc, id: string, user: number): string {
  const entry: DeviceEntry = { n: net.devices.size + 1, user, kind: 'phone', name: id, key: `key_${id}`, commOnly: false, addedAt: 0 };
  net.devices.set(id, entry);
  pc.numbers.know({ list: 'devices', entry });
  pc.repo.upsert(record(id, { kind: 'phone', role: 'client' }));
  return id;
}
/** What a phone takes from `pc` from its place on, page by page, and the place it is at then. */
async function takes(pc: Pc, phone: string, place: { after: number; epoch: string } = { after: 0, epoch: '' }) {
  const rows: Page['rows'] = [];
  for (let i = 0; i < 50; i++) {
    const page = await pc.sync.core.serve(place, phone) as Page;
    rows.push(...page.rows);
    place = { after: page.next, epoch: page.epoch };
    if (!page.more) break;
  }
  return {
    place,
    chat: (id: string) => rows.filter((row) => row.k === 'conversations' && row.id === id).at(-1),
    bodies: rows.filter((row) => row.k === 'messages' && row.s).map((row) => row.s!.body),
  };
}

test('a CEO\'s phone takes its own person\'s chats only, from whichever PC of the company', async (t) => {
  const { net, make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  link(host, lena);
  await settled();
  const [hisPhone, herPhone] = [phoneAt(net, host, 'dev_sphone', 1), phoneAt(net, host, 'dev_lphone', 2)];
  const hers = open(lena);
  say(lena, hers, 'zebra');
  await settled();
  const before = await takes(host, herPhone);
  assert.deepEqual([before.chat(hers)?.s?.id ?? before.chat(hers)?.id, before.bodies], [hers, ['zebra']]);

  const his = open(host);
  say(host, his, 'walrus');
  await settled();
  const [onHis, onHers] = [await takes(host, hisPhone), await takes(host, herPhone, before.place)];
  assert.ok(onHis.chat(his)?.s, 'his own is on his phone');
  assert.deepEqual([onHis.bodies, onHis.chat(hers)?.s], [['walrus'], null]);
  assert.deepEqual([onHers.bodies, onHers.chat(his)?.s], [['zebra'], null], 'her phone asked once more from the start');
  // A phone takes only what is newer: the removal has the row's own time and a maker that sorts after it.
  const [row, gone] = [onHis.chat(his)!, onHers.chat(his)!];
  assert.deepEqual([gone.l, gone.at, gone.by > row.by], [row.l, row.at, true]);
  assert.notEqual(onHers.place.epoch, before.place.epoch);
});

test('one CEO: his phone takes every chat, under the list\'s plain id', async (t) => {
  const { net, make } = company(t, false);
  const host = make('dev_host', 1);
  const phone = phoneAt(net, host, 'dev_sphone', 1);
  const id = open(host);
  say(host, id, 'walrus');
  const got = await takes(host, phone);
  assert.ok(got.chat(id)?.s);
  assert.deepEqual(got.bodies, ['walrus']);
  assert.equal(got.place.epoch, host.sync.core.feed.epoch());
});
