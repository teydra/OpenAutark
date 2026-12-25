// Two CEOs of one company are both `human` on their own PCs: their own chats with the same agent stay two chats, each found
// and opened by its own CEO only, while the agent answers in both from the PC it runs on.
// Owns: whose chat with an agent is whose across PCs (chat/own-pair.ts, chat/direct.ts) – new ones by their mark, old ones by
// their id –, and whom an answer there is told.
// Never: a real agent, phone or window; what a CEO's phone takes is ceo-phones.test.ts, what a call of the open window gets is
// rpc/ceo-chats-door.test.ts, and whom an agent opens a chat with is tools/chat-open-ceos.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { ownChats } from '../../../src/runtime/chat/own-pair.ts';
import { asPerson } from '../../../src/runtime/devices/sync/employee.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { ASSIGNED, deviceKey, noteGift } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { agent } from '../chat/harness.ts';
import { AGENT, BEN, company, employee, find, LENA, lines, open, ownOf, PAIR, say, settled } from './ceo-net.ts';
import { link, type Pc } from './sync-net.ts';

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
  host.h.chats.create({ id: '1.9.7', agentIds: [AGENT], createdBy: 'human' }); // no device 9 in the company's list: whose it is nobody knows
  for (const { h } of [host, lena]) h.db.run('UPDATE conversations SET title_named = 0'); // create takes a given id for a task's room, which counts as named
  link(host, lena);
  await settled();
  assert.equal(host.h.db.get<{ named: number }>('SELECT title_named AS named FROM conversations WHERE id = ?', ['2.2.7'])?.named, 0, 'he holds it as one he could adopt');
  const his = open(host);
  assert.ok(!['2.2.7', '1.9.7'].includes(his), his);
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
  const ben = employee(net, host);
  host.numbers.know({ list: 'devices', entry: { ...lena.device, n: 3, user: ben, name: 'dev_ben', key: 'key_dev_ben' } });
  assert.equal(whose('3.3.7', 'human', 6000), undefined, 'an employee is no CEO');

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
  const { net, make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)];
  employee(net, lena);
  const [human, herself, ben] = ['human', LENA, BEN].map((memberId) => ({ memberId, kind: 'human' }) as const);
  const [otto, mara] = [AGENT, 'ag_mara'].map((memberId) => ({ memberId, kind: 'agent' }) as const);
  const own = ownChats(lena.h.services)!;
  const others = (settings: ConversationSettings, members: Parameters<typeof own.others>[1]) =>
    own.others({ id: 'ch_old', createdBy: 'human', createdAt: 1, settings: { ownOf: 'human', ...settings } }, members);
  assert.equal(others({}, [human, otto]), true, 'control: his own chat with one agent');
  assert.equal(others({}, [human, otto, mara]), false, 'a group');
  assert.equal(others({ room: true }, [human, otto]), false, 'a voice room');
  assert.equal(others({ system: 'customize' }, [human, otto]), false, 'the app\'s own');
  assert.equal(others({}, [otto, mara]), false, 'two agents');
  for (const people of [[human, herself], [herself, human]]) assert.equal(others({}, people), false, 'two people');
  assert.equal(others({}, [ben, otto]), false, 'an employee\'s chat with an agent');

  // A person named by their record is that person on every PC, whatever a mark says.
  assert.equal(others({}, [herself, otto]), false, 'she herself');
  const his = ownChats(host.h.services)!;
  assert.equal(his.others({ id: 'ch_old', createdBy: LENA, createdAt: 1, settings: {} }, [herself, otto]), true, 'hers on his PC');
});

test('only a chat a CEO starts alone with one agent is marked as theirs', (t) => {
  const { net, make } = company(t);
  const lena = make('dev_lena', 2);
  const { chats, db, org, services } = lena.h;
  employee(net, lena);
  const mara = agent('ag_mara', 'Mara');
  new AgentRepo(db).save(mara);
  org.add(mara);
  const mark = (input: Partial<Parameters<typeof chats.create>[0]>) => ownOf(lena, chats.create({ agentIds: [AGENT], createdBy: 'human', ...input }).id);
  assert.equal(mark({}), LENA, 'control');
  assert.equal(mark({ createdBy: AGENT }), undefined, 'an agent may write to either CEO');
  assert.equal(mark({ agentIds: [AGENT, mara.id] }), undefined, 'a group');
  assert.equal(mark({ people: [BEN] }), undefined, 'an employee is in it');
  assert.equal(mark({ settings: { room: true } }), undefined, 'a voice room');
  assert.equal(mark({ settings: { system: 'customize' } }), undefined, 'the app\'s own');
  assert.equal(mark({ id: '2.2.90' }), undefined, 'a task\'s room');
  assert.equal(ownOf(lena, findOrCreateDirect(services, 'human', BEN)), undefined, 'two people');
});

test('an employee\'s PC, and that of a CEO who has left, tell nobody\'s chats apart', (t) => {
  const { net, make } = company(t);
  const lena = make('dev_lena', 2);
  const ben = make('dev_ben', employee(net, lena));
  assert.equal(ownChats(lena.h.services)?.me, LENA, 'control');
  assert.equal(ownChats(ben.h.services), undefined);
  assert.equal(ownOf(ben, open(ben)), undefined);
  lena.numbers.know({ list: 'users', entry: { ...net.users.get(2)!, status: 'removed' } });
  assert.equal(ownChats(lena.h.services), undefined);
});

test('one CEO: an untitled pair is still adopted, stays the default when archived, and carries no mark', (t) => {
  const { net, make } = company(t, false);
  const pc = make('dev_host', 1);
  employee(net, pc); // one more person, not one more CEO
  const { id } = pc.h.chats.create({ agentIds: [AGENT], createdBy: 'human' });
  assert.equal(find(pc), undefined);
  assert.equal(open(pc), id);
  assert.deepEqual(pc.h.chats.get(id)?.settings.directPair, [AGENT, 'human']);
  pc.h.chats.archive(id);
  assert.deepEqual([find(pc), open(pc)], [id, id]);
  assert.equal(ownOf(pc, id), undefined);
});

test('one CEO: of two old default chats the newest is opened, wherever it was made', (t) => {
  const { make } = company(t, false);
  const pc = make('dev_host', 1); // device 1; nobody here knows a device 9
  for (const id of ['1.1.7', '1.9.7']) {
    pc.h.chats.create({ id, agentIds: [AGENT], createdBy: 'human', settings: PAIR });
    pc.h.clock.advance(60_000);
  }
  assert.deepEqual([find(pc), open(pc)], ['1.9.7', '1.9.7']);
});

test('an old chat that more than two were in is nobody\'s own by its id: it may have been everybody\'s', (t) => {
  const { make } = company(t);
  const [host, lena] = [make('dev_host', 1), make('dev_lena', 2)]; // devices 1 and 2
  host.numbers.know({ list: 'devices', entry: lena.device });
  const old = (id: string, settings: ConversationSettings = {}) => host.h.chats.create({ id, agentIds: [AGENT], createdBy: 'human', settings }).id;
  const left = (id: string, member: string, kind: 'agent' | 'human' | 'external') =>
    host.h.db.run(`INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at, left_at) VALUES (?, ?, ?, 'member', 0, 0, 1)`, [id, member, kind]);
  const own = ownChats(host.h.services)!;
  assert.deepEqual([own.inChat(old('1.1.7')), own.inChat(old('2.2.7')), own.theirs('2.2.7')], ['human', LENA, true], 'control: always the two');
  left(old('2.2.8'), 'ag_gone', 'agent');
  left(old('2.2.9'), BEN, 'human');
  left(old('1.1.8'), 'ag_gone', 'agent');
  assert.deepEqual([own.inChat('2.2.8'), own.inChat('2.2.9'), own.inChat('1.1.8'), own.theirs('2.2.8')], [undefined, undefined, undefined, false]);
  left(old('2.2.10'), 'ext_guest', 'external');
  assert.equal(own.inChat('2.2.10'), LENA, 'a guest from outside makes no group');
  left(old('2.2.11', { ownOf: LENA }), 'ag_gone', 'agent');
  assert.equal(own.inChat('2.2.11'), LENA, 'the mark says it for certain');
});
