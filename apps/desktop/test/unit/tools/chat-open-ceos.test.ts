// Two CEOs of one company, for an agent's chat.open: "human" is the CEO in whose own chat the turn runs, else the one of this
// PC; a later CEO named by their record gets the 1:1 their own PC opens, not a second one beside it.
// Owns: whom chat.open and chat.update mean with two CEOs, and who counts as one (chat/own-pair.ts isCeo).
// Never: who may be seated with whom (chat-joins.test.ts), or whose a chat is across PCs (devices/ceo-directs.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import { lineLabel } from '../../../src/runtime/context/render.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { ownChats } from '../../../src/runtime/chat/own-pair.ts';
import { namedOne } from '../../../src/runtime/tools/builtin/chat-joins.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { agent, harness } from '../chat/harness.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';
import { runToday } from './today.ts';

const [LENA, BEN] = ['per_lena000001', 'per_ben0000001']; // the second CEO, an employee
const [AVA, CLEO] = ['ag_ava', 'ag_cleo'];
const PAIR: ConversationSettings = { direct: true, directPair: [AVA, 'human'] };
const SECOND: UserEntry = { n: 2, kind: 'human', name: 'Lena', role: 'ceo', ref: LENA, status: 'active' };
const STAFF: UserEntry = { n: 3, kind: 'human', name: 'Ben', role: 'member', ref: BEN, status: 'active' };

function setup() {
  const h = harness();
  const person = (id: string, name: string, scopes: string) =>
    h.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, ?, 'active', ?, 0, 0)`, [id, name, scopes]);
  person(LENA, 'Lena', '{"spaces":"all","role":"ceo"}');
  person(BEN, 'Ben', '{"spaces":"all"}');
  let profile = 'Sam';
  const names: Record<string, string> = { human: 'Sam', [LENA]: 'Lena', [BEN]: 'Ben' };
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: profile, timezone: 'UTC' } }) },
    people: { nameOf: (id: string) => names[id], get: () => undefined },
  });
  h.org.add(agent(AVA, 'Ava'));
  h.org.add(agent(CLEO, 'Cleo'));
  const services = h.services as RuntimeServices;
  /** A chat of Ava with a CEO, as it is stored; without `title` it is one the agent may take for the pair's 1:1. */
  const chat = (settings: ConversationSettings, title?: string) =>
    h.chats.create({ agentIds: [AVA], createdBy: 'human', settings, ...(title ? { title } : {}) }).id;
  /** From here on this is the PC of CEO `user`. Chats made before keep only the mark they were given. */
  const pcOf = (user: 1 | 2, users: UserEntry[] = [{ ...FIRST, name: 'Sam' }, SECOND, STAFF]) => {
    profile = user === 2 ? 'Lena' : 'Sam';
    const numbers = new FakeNumbers(h.bus, { user, device: user });
    for (const entry of users) numbers.know({ list: 'users', entry });
    for (const n of [1, 2]) numbers.know({ list: 'devices', entry: { n, user: n, kind: 'pc', name: `PC ${n}`, key: `key_${n}`, commOnly: false, addedAt: 0 } });
    services.numbers = numbers;
  };
  /** Ava calls a tool in the chat `where` (a split part: only its parent's chat is known). */
  const run = async (name: string, args: Record<string, unknown>, where: { conversationId?: string; split?: { parentConversationId: string } } = {}) => {
    const ctx = {
      agent: h.org.get(AVA)!, runId: 'run_ava', mode: 'general', services, signal: new AbortController().signal, status: () => {}, ...where,
    } as unknown as ToolContext;
    return runToday(chatTools, name, args, ctx);
  };
  const opens = async (args: Record<string, unknown>, where?: { conversationId?: string; split?: { parentConversationId: string } }) => {
    const out = await run('chat.open', args, where);
    const text = (out.content[0] as { text: string }).text;
    assert.notEqual(out.isError, true, text);
    const { chatId, title } = JSON.parse(text) as { chatId: string; title: string };
    if (args.with === 'Lena' || args.with === ' sam ') assert.equal(title, args.with === 'Lena' ? 'Lena' : 'Sam');
    return chatId;
  };
  const seen = (id: string) => ({
    ownOf: h.chats.get(id)?.settings.ownOf,
    members: h.chats.members(id).filter((member) => !member.leftAt).map((member) => member.memberId).sort(),
  });
  const group = () => h.chats.create({ title: 'Office', agentIds: [AVA, CLEO], createdBy: 'human' }).id;
  return { ...h, services, chat, pcOf, run, opens, seen, group };
}

test('the second profile and her record name one person; a different Lena still needs an id', () => {
  const h = setup();
  h.pcOf(2);
  const ctx = { services: h.services } as ToolContext;
  assert.equal(namedOne(ctx, 'Lena'), LENA);
  assert.equal(namedOne(ctx, 'Sam'), 'human');
  h.org.add(agent('ag_other', 'Lena'));
  const two = namedOne(ctx, 'Lena');
  assert.ok(typeof two !== 'string' && two.refused.includes('fits') && two.refused.includes('ag_other'));
});

test('suggest the first CEO by a unique full name, never by the chat-relative alias', async () => {
  const h = setup();
  const [his, hers] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA })];
  h.pcOf(2, [{ ...FIRST, name: 'Sam White' }, SECOND, STAFF]);
  h.org.add(agent('ag_gray', 'Sam Gray'));
  const refused = async (name: string) => {
    const out = await h.run('chat.open', { with: name }, { conversationId: hers });
    assert.equal(out.isError, true);
    const text = (out.content[0] as { text: string }).text;
    assert.doesNotMatch(text, /\(human\)/i);
    return text;
  };
  for (const name of ['Sam', 'Nobody']) assert.match(await refused(name), /Sam White/);
  assert.equal(await h.opens({ with: 'Sam White' }, { conversationId: hers }), his);
  h.org.add(agent('ag_white', 'Sam White'));
  assert.match(await refused('Sam White'), /ag_white/);
});

for (const user of [1, 2] as const) {
  test(`on PC ${user}, names and aliases are checked before grouping or adding members`, async () => {
    const h = setup();
    const [his, hers] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA })];
    h.pcOf(user);
    for (const names of [['human', 'Sam'], ['Sam', 'CEO']]) {
      const out = await h.run('chat.open', { with: names }, { conversationId: hers });
      assert.equal(out.isError, true);
    }
    const same = await h.opens({ with: ['human', 'Lena'] }, { conversationId: hers });
    assert.deepEqual(h.seen(same).members, [AVA, LENA]);
    const topic = await h.opens({ with: ['human', 'Sam'] }, { conversationId: his });
    assert.equal(h.seen(topic).ownOf, 'human');
    const add = (chat: string, ...names: string[]) => h.run('chat.update', { chat, add: names }, { conversationId: his });
    for (const names of [['Sam'], ['human', 'Sam']]) {
      const out = await add(hers, ...names);
      assert.equal(out.isError, true);
      assert.match((out.content[0] as { text: string }).text, /Nothing was changed/);
    }
    assert.deepEqual(h.seen(hers), { ownOf: LENA, members: [AVA, 'human'] });
    assert.notEqual((await add(hers, 'Lena')).isError, true, 'already there under human');
    assert.notEqual((await add(his, 'Sam')).isError, true);
    const empty = await h.opens({ with: [CLEO] });
    const first = await add(empty, 'Sam');
    assert.equal(first.isError, true);
    assert.doesNotMatch((first.content[0] as { text: string }).text, /"human"/);
    const group = await h.opens({ with: ['Sam', CLEO] });
    assert.notEqual((await add(group, 'Lena')).isError, true);
    assert.deepEqual(h.seen(group).members, [AVA, CLEO, 'human', LENA]);
  });

  test(`on PC ${user}, adding an agent to a topic keeps the same CEO seated under human`, async () => {
    const h = setup();
    const hers = h.chat({ ...PAIR, ownOf: LENA });
    h.pcOf(user);
    const chat = await h.opens({ with: 'human', title: 'Plans' }, { conversationId: hers });
    const add = (name: string) => h.run('chat.update', { chat, add: [name] });
    assert.notEqual((await add(CLEO)).isError, true);
    assert.equal((await add('Sam')).isError, true);
    assert.notEqual((await add('Lena')).isError, true);
    assert.deepEqual(h.seen(chat), { ownOf: LENA, members: [AVA, CLEO, 'human'] });
  });

  test(`on PC ${user}, an untitled group names both CEOs without making either its owner or writer`, async () => {
    const h = setup();
    h.pcOf(user);
    const out = await h.run('chat.open', { with: ['Sam', 'Lena'] });
    const { chatId, title } = JSON.parse((out.content[0] as { text: string }).text) as { chatId: string; title: string };
    assert.equal(title, 'Sam, Lena');
    assert.equal(ownChats(h.services)!.inChat(chatId), undefined);
    const ctx = { services: h.services, agentId: AVA, humanName: user === 1 ? 'Sam' : 'Lena', now: 1000, zone: 'UTC' };
    const line = { conversationId: chatId, authorId: 'human', authorKind: 'human', kind: 'text',
      createdAt: 1000, seq: 1, silent: false } as const;
    assert.ok(lineLabel(ctx, line).includes(`"Sam, Lena" · ${ctx.humanName} (CEO) ·`));
    assert.ok(lineLabel(ctx, { ...line, meta: { device: 'key_2' } }).includes('"Sam, Lena" · Lena (CEO) 2.2 ·'));
  });

  test(`on PC ${user}, a CEO's name opens that CEO's 1:1 even from the other one's chat`, async () => {
    const h = setup();
    const [his, hers] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA })];
    h.pcOf(user);
    assert.equal(await h.opens({ with: ' sam ' }, { conversationId: hers }), his);
    assert.equal(await h.opens({ with: 'Lena' }, { conversationId: his }), hers);
    for (const named of ['Sam', ['Sam'], [AVA, 'Sam']]) {
      const topic = await h.opens({ with: named, title: 'Garden' }, { conversationId: hers });
      assert.equal(h.seen(topic).ownOf, 'human');
    }
    const topic = await h.opens({ with: ['Lena'], title: 'Plans' }, { conversationId: his });
    assert.deepEqual(h.seen(topic).members, [AVA, LENA]);
    const group = await h.opens({ with: ['Lena', 'Sam', CLEO] });
    assert.deepEqual(h.seen(group).members, [AVA, CLEO, 'human', LENA]);
  });

  test(`on PC ${user}, the agent reads both CEOs' own names and numbers, and the writer in a group`, () => {
    const h = setup();
    const [his, hers, group] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA }), h.group()];
    h.pcOf(user);
    const ctx = { services: h.services, agentId: AVA, humanName: user === 1 ? 'Sam' : 'Lena', now: 1000, zone: 'UTC' };
    const label = (conversationId: string, key?: string) => {
      const line = { id: 'msg_example01', conversationId, authorId: 'human', authorKind: 'human', kind: 'text',
        createdAt: 1000, seq: 1, silent: false, meta: key ? { device: key } : {} } as const;
      return lineLabel(ctx, line);
    };
    assert.ok(label(hers).includes('"Lena" · Lena (CEO) ·'));
    assert.ok(label(his).includes('"Sam" · Sam (CEO) ·'));
    assert.ok(label(hers, 'key_2').includes('"Lena" · Lena (CEO) 2.2 ·'));
    assert.ok(label(his, 'key_1').includes('"Sam" · Sam (CEO) 1.1 ·'));
    assert.ok(label(group, 'key_1').includes(' · Sam (CEO) 1.1 ·'));
    assert.ok(label(group).includes(` · ${ctx.humanName} (CEO) ·`));
    assert.ok(label(group, 'key_2').includes(' · Lena (CEO) 2.2 ·'));
    assert.ok(label(group, 'key_unknown').includes(` · ${ctx.humanName} (CEO) `));
  });

  test(`on the PC of CEO ${user}, "human" is the CEO in whose own chat the turn runs, elsewhere this PC's`, async () => {
    const h = setup();
    const [his, hers, group] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA }), h.group()];
    const [hisTopic, herTopic] = [h.chat({ ownOf: 'human' }, 'Garden'), h.chat({ ownOf: LENA }, 'Budget')];
    h.pcOf(user);
    const human = { with: 'human' };
    assert.equal(await h.opens(human, { conversationId: hers }), hers);
    assert.equal(await h.opens(human, { conversationId: his }), his);
    assert.equal(await h.opens(human, { conversationId: herTopic }), hers, 'from a chat about one topic too');
    assert.equal(await h.opens(human, { conversationId: hisTopic }), his);
    assert.equal(await h.opens(human, { split: { parentConversationId: hers } }), hers, 'a part of the turn');
    assert.equal(await h.opens(human, { split: { parentConversationId: his } }), his);
    const here = user === 1 ? his : hers;
    for (const conversationId of [group, 'ch_none', undefined]) assert.equal(await h.opens(human, { conversationId }), here, String(conversationId));
  });

  test(`on the PC of CEO ${user}, a missing 1:1 with the CEO meant is taken from their untitled chat, or made and marked as theirs`, async () => {
    for (const ownOf of ['human', LENA]) {
      const adopts = setup();
      const plain = adopts.chat({ ownOf });
      adopts.chat({ ownOf: ownOf === LENA ? 'human' : LENA }); // the other's, a newer one
      adopts.pcOf(user);
      assert.equal(await adopts.opens({ with: 'human' }, { conversationId: plain }), plain);
      assert.deepEqual(adopts.chats.get(plain)?.settings.directPair, [AVA, 'human']);

      const makes = setup();
      const topic = makes.chat({ ownOf }, 'Budget');
      const others = makes.chat({ ...PAIR, ownOf: ownOf === LENA ? 'human' : LENA });
      makes.pcOf(user);
      const made = await makes.opens({ with: 'human' }, { conversationId: topic });
      assert.ok(![topic, others].includes(made));
      assert.deepEqual(makes.seen(made), { ownOf, members: [AVA, 'human'] });
      assert.equal(await makes.opens({ with: 'human' }, { conversationId: topic }), made, 'the same one the next time');
    }
  });

  test(`on the PC of CEO ${user}, a new chat with "human" about a topic is the CEO's in whose chat the turn runs`, async () => {
    const h = setup();
    const [his, hers, group] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA }), h.group()];
    h.pcOf(user);
    const mark = async (conversationId: string, more: Record<string, unknown> = {}) =>
      h.seen(await h.opens({ with: 'human', title: 'Budget', ...more }, { conversationId })).ownOf;
    assert.deepEqual([await mark(hers), await mark(his)], [LENA, 'human']);
    assert.equal(await mark(group), undefined, 'an agent may write to either CEO');
    assert.equal(await mark(hers, { room: true }), undefined, 'a voice room is everybody\'s');
    assert.equal(await mark(hers, { with: ['human', CLEO] }), undefined, 'a group too');
  });
}

test('the second CEO named by her record: the 1:1 her own PC opens, from whichever chat', async () => {
  const h = setup();
  const [his, hers] = [h.chat({ ...PAIR, ownOf: 'human' }), h.chat({ ...PAIR, ownOf: LENA })];
  h.pcOf(1);
  for (const conversationId of [his, hers, undefined]) assert.equal(await h.opens({ with: LENA }, { conversationId }), hers);

  const makes = setup();
  const other = makes.chat({ ...PAIR, ownOf: 'human' });
  makes.pcOf(1);
  const made = await makes.opens({ with: LENA }, { conversationId: other });
  assert.deepEqual(makes.seen(made), { ownOf: LENA, members: [AVA, 'human'] });
  makes.pcOf(2);
  assert.equal(findOrCreateDirect(makes.services, 'human', AVA), made, 'what her own PC opens');
});

test('a chat with her from before, which names her by her record, is still the one that opens', async () => {
  const h = setup();
  const old = findOrCreateDirect(h.services, AVA, LENA);
  h.pcOf(1);
  assert.equal(await h.opens({ with: LENA }), old);
});

test('an employee gets a 1:1 by their record as before, and one CEO alone gets no mark', async () => {
  const h = setup();
  const his = h.chat({ ...PAIR, ownOf: 'human' });
  h.pcOf(1);
  assert.deepEqual(h.seen(await h.opens({ with: BEN }, { conversationId: his })), { ownOf: undefined, members: [AVA, BEN] });

  const alone = setup();
  const group = alone.group();
  alone.pcOf(1, [FIRST, STAFF]);
  const made = await alone.opens({ with: 'human' }, { conversationId: group });
  const topic = await alone.opens({ with: 'human', title: 'Budget' }, { conversationId: made });
  assert.deepEqual([alone.seen(made).ownOf, alone.seen(topic).ownOf], [undefined, undefined]);
});

test('a CEO is who has the role now: no employee, nobody who has left, nobody unknown', () => {
  const h = setup();
  h.pcOf(1);
  const isCeo = (ref: string) => ownChats(h.services)!.isCeo(ref);
  assert.deepEqual(['human', LENA, BEN, 'per_nobody0001'].map(isCeo), [true, true, false, false]);
  h.pcOf(1, [FIRST, { ...SECOND, status: 'removed' }]);
  assert.equal(isCeo(LENA), false);
});
