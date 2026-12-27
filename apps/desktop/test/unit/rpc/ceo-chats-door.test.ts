// Two CEOs of one company, at the door of one PC: what a window or a phone of one of them gets of the other's own chat with
// an agent. It is in no list of theirs. The first CEO may open it by its id and read it, and changes nothing in it; for a
// later CEO it does not exist. Everything the two share (a group, a voice room, a task's room) stays with both.
// Owns: rpc/actor.ts (listed, mayAct, readOnly), the chat and message calls that ask it, and rpc/own-events.ts, through the
// real server. Never: whose a chat is across PCs, or what a phone copies (devices/ceo-directs.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { NowList } from '../../../src/shared/model/now-list.ts';
import type { DecisionRequest } from '../../../src/runtime/contracts.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { type At, code, FIRST, LENA, listed, MARA, OTTO, pc, SECOND } from './ceo-pc.ts';
import { settle, TestClient } from './s1-helpers.ts';

for (const user of [1, 2] as const) {
  test(`CEO ${user}: a withdrawn meeting clears the open window and phone by id and reference only`, async (t) => {
    const at = pc(t, user);
    const clients = [at.window, at.phone];
    for (const client of clients) await client.call('events.subscribe', { topics: ['chats'] });
    const settings = { meeting: 'restricted' as const };
    const { id } = at.chats.create({ title: 'Board', createdBy: 'human', agentIds: [OTTO], settings: { ...settings, ownOf: user === 1 ? 'human' : LENA } });
    await settle();
    for (const client of clients) assert.ok(client.events('conversation.upserted').some((e) => (e.data as { id: string }).id === id));
    at.clock.advance(1000);
    at.chats.setMembers(id, { remove: ['human'] }, 'human');
    at.chats.update(id, { title: 'Later title' }, OTTO);
    at.chats.create({ title: 'Never invited', createdBy: OTTO, agentIds: [OTTO], humans: false, settings });
    await settle();
    for (const client of clients) {
      const removed = client.events('conversation.removed');
      assert.ok(removed.length);
      const { chatRef } = at.chats.get(id)!;
      assert.ok(chatRef);
      for (const event of removed) assert.deepEqual(event.data, { id, chatRef });
      assert.doesNotMatch(JSON.stringify(client.events('conversation.upserted')), /Later title|Never invited/);
    }
  });
}

/** Every call that would change the other CEO's chat, or something in it. */
const changes = ({ theirs: { id, line, answer } }: At): [string, Record<string, unknown>][] => [
  ['messages.send', { conversationId: id, body: 'hello' }],
  ['messages.edit', { id: line.id, body: 'changed' }],
  ['messages.delete', { id: line.id }],
  ['messages.stop', { conversationId: id }],
  ['messages.retry', { messageId: answer.id }],
  ['chats.update', { id, title: 'Changed' }],
  ['chats.members', { id, add: [MARA] }],
  ['chats.archive', { id }],
  ['chats.unarchive', { id }],
  ['chats.delete', { id }],
];
/** What is stored of a chat: none of the calls above may move it. */
const stored = (at: At, id: string) => {
  const chat = at.chats.get(id);
  return { title: chat?.title, archivedAt: chat?.archivedAt, settings: chat?.settings, members: at.chats.members(id), lines: at.chats.messages(id).map((line) => [line.id, line.body]) };
};

for (const user of [1, 2] as const) {
  test(`CEO ${user}: the lists of window and phone hold their own chat and all that is shared, not the other CEO's own`, async (t) => {
    const at = pc(t, user);
    const group = at.chats.create({ title: 'Office', agentIds: [OTTO, MARA], createdBy: 'human' }).id;
    const room = at.chats.create({ title: 'Voice', agentIds: [OTTO], createdBy: 'human', settings: { room: true } }).id;
    const task = at.tasks.create({ title: 'Count the chairs', assigneeKind: 'agent', assigneeId: OTTO, createdBy: 'human' });
    const elsewhere = user === 1 ? '2.2.50' : '1.1.50'; // made on the other CEO's PC: its room has the task's id
    at.db.run('UPDATE tasks SET id = ? WHERE id = ?', [elsewhere, task.id]);
    const { id: thread } = await at.window.call<{ id: string }>('chats.thread', { taskId: elsewhere });
    assert.equal(thread, elsewhere);
    for (const client of [at.window, at.phone]) {
      const ids = await listed(client);
      assert.deepEqual([at.mine.id, group, room].filter((id) => !ids.includes(id)), []);
      assert.equal(ids.includes(at.theirs.id), false);
      assert.equal((await client.call<{ id: string }>('chats.get', { id: thread })).id, thread);
      assert.equal(await code(client, 'messages.send', { conversationId: thread, body: 'Also the tables' }), undefined);
    }
  });

  test(`CEO ${user}: nothing in the other CEO's own chat can be changed from here, everything in their own can`, async (t) => {
    const at = pc(t, user);
    const before = stored(at, at.theirs.id);
    const refused = user === 1 ? 'forbidden' : 'not_found';
    for (const [method, params] of changes(at)) assert.deepEqual([method, await code(at.window, method, params)], [method, refused]);
    for (const [method, params] of changes(at).slice(0, 3)) assert.deepEqual([method, await code(at.phone, method, params)], [method, refused], 'phone');
    assert.deepEqual(stored(at, at.theirs.id), before);
    assert.deepEqual([at.dispatcher.interrupts, at.dispatcher.urgents], [[], []]);

    // Control: the same calls in their own chat are not held back by the rule. Two have an older no of their own: this answer
    // did not fail, so there is nothing to retry, and a 1:1 stays two.
    const olderNo = ['messages.retry', 'chats.members'];
    for (const [method, params] of changes({ ...at, theirs: at.mine })) {
      assert.deepEqual([method, await code(at.window, method, params)], [method, olderNo.includes(method) ? 'conflict' : undefined]);
    }
    assert.equal(at.chats.get(at.mine.id), undefined, 'deleted, as asked');
  });

  test(`CEO ${user}: what waits for them, the ticks and a spoken name know only their own chat with the agent`, async (t) => {
    const at = pc(t, user);
    const rows = (await at.window.call<NowList>('tasks.now', {})).rows.map((row) => row.id);
    assert.deepEqual([rows.includes(at.mine.id), rows.includes(at.theirs.id)], [true, false]);

    const feed = new Feed(at.db, () => 1);
    for (const { line } of [at.mine, at.theirs]) feed.put('messages', line.id, { l: 1, at: 1, by: '1' });
    const ticks = async ({ id, line }: At['mine']) => Object.keys(await at.window.call<object>('sync.receipts', { conversationId: id, ids: [line.id] }));
    assert.deepEqual(await ticks(at.mine), [at.mine.line.id], 'control: their own');
    assert.deepEqual(await ticks(at.theirs), user === 1 ? [at.theirs.line.id] : [], 'the first CEO may read it, so its ticks too');

    // Both chats are called Otto. With the other CEO's among them the name would fit two, and nobody would be called.
    const said = JSON.stringify(await at.window.call('calls.said', { words: 'Call Otto.', final: true }));
    assert.deepEqual([said.includes(at.mine.id), said.includes(at.theirs.id)], [true, false], said);
    assert.equal((await at.window.call<{ conversationId: string } | null>('calls.auto', { words: 'Call Otto' }))?.conversationId, at.mine.id);
  });

  test(`CEO ${user}: the order of what waits goes by what they wrote last, never by the other CEO's words`, async (t) => {
    const at = pc(t, user);
    for (const word of ['chairs', 'tables']) { // two answers wait, so there is an order to ask for
      const { id } = at.chats.create({ agentIds: [MARA], createdBy: 'human' });
      at.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: `Look for ${word}` });
      at.clock.advance(1000);
      at.chats.send({ conversationId: id, authorId: MARA, authorKind: 'agent', body: `Found ${word}` });
    }
    for (const [chat, body] of [[at.mine, 'Book the train'], [at.theirs, 'Payroll for Anna']] as const) {
      at.clock.advance(1000);
      at.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body });
    }
    const told: string[] = [];
    at.services.decisions = {
      available: () => true,
      decide: async (request: DecisionRequest) => { told.push(String(request.context)); return { confidence: 0.9, by: 'fake', outcome: 'none_fit', none: true }; },
    } as unknown as typeof at.services.decisions;
    await at.window.call('tasks.now', { rank: true });
    assert.deepEqual([told.length > 0, told.every((text) => text.includes('Book the train')), told.some((text) => text.includes('Payroll'))], [true, true, false], told[0]);
  });

  test(`CEO ${user}: a chat started in the window with one agent is their own, one with two agents is everybody's`, async (t) => {
    const at = pc(t, user);
    const ownOf = async (agentIds: string[]) => at.chats.get((await at.window.call<{ id: string }>('chats.create', { agentIds })).id)?.settings.ownOf;
    assert.deepEqual([await ownOf([OTTO]), await ownOf([OTTO, MARA])], [user === 1 ? 'human' : LENA, undefined]);
  });
}

test('the first CEO reads the other CEO\'s chat by its id, and leaves no trace of having read it', async (t) => {
  const at = pc(t, 1);
  const { id, answer } = at.theirs;
  const other = await at.window.call<{ id: string; readOnly?: boolean }>('chats.get', { id });
  assert.deepEqual([other.id, other.readOnly], [id, true]);
  assert.equal((await at.window.call<{ readOnly?: boolean }>('chats.get', { id: at.mine.id })).readOnly, undefined);
  assert.deepEqual((await at.window.call<Message[]>('messages.list', { conversationId: id })).map((line) => line.body), ['question zebra', 'answer zebra']);
  const cursor = (chat: string) => at.chats.members(chat).find((member) => member.memberId === 'human')?.readSeq;
  const before = cursor(id);
  assert.ok(before! < answer.seq, 'the answer is unread');
  assert.deepEqual(await at.window.call('chats.markRead', { id, seq: answer.seq }), { ok: true });
  assert.equal(cursor(id), before, 'the row says human for her: reading here must not read it for her');
  await at.window.call('chats.markRead', { id: at.mine.id, seq: at.mine.answer.seq });
  assert.equal(cursor(at.mine.id), at.mine.answer.seq, 'control: his own');
});

test('for a later CEO the first CEO\'s chat does not exist, by its id neither', async (t) => {
  const at = pc(t, 2);
  const { id, answer } = at.theirs;
  for (const [method, params] of [['chats.get', { id }], ['messages.list', { conversationId: id }], ['chats.markRead', { id, seq: answer.seq }]] as const) {
    assert.deepEqual([method, await code(at.window, method, params)], [method, 'not_found']);
  }
  assert.equal((await at.window.call<{ id: string }>('chats.get', { id: at.mine.id })).id, at.mine.id);
});

test('a search finds no line of the other CEO\'s chat; the first CEO finds it when he names that chat', async (t) => {
  const [his, hers] = [pc(t, 1), pc(t, 2)];
  const found = async (at: At, params: Record<string, unknown>) =>
    (await at.window.call<{ message: Message }[]>('chats.search', params)).map((hit) => hit.message.conversationId);
  assert.deepEqual(new Set(await found(his, { text: 'walrus' })), new Set([his.mine.id]), 'control: his own');
  assert.deepEqual(new Set(await found(hers, { text: 'zebra' })), new Set([hers.mine.id]), 'control: her own');
  assert.deepEqual([await found(his, { text: 'zebra' }), await found(hers, { text: 'walrus' })], [[], []]);
  assert.deepEqual(await found(his, { text: 'question', limit: 1 }), [his.mine.id], 'her newer line does not take the place of his');
  for (let n = 0; n < 12; n++) his.chats.send({ conversationId: his.theirs.id, authorId: OTTO, authorKind: 'agent', body: `question ${n}` }); // more than one look brings
  assert.deepEqual(await found(his, { text: 'question', limit: 2 }), [his.mine.id], 'nor do many of them');
  assert.deepEqual(new Set(await found(his, { text: 'zebra', conversationId: his.theirs.id })), new Set([his.theirs.id]));
  assert.deepEqual(await found(hers, { text: 'walrus', conversationId: hers.theirs.id }).catch(() => []), []);
});

for (const user of [1, 2] as const) {
  test(`CEO ${user}: a new line in the other CEO's chat moves no list here${user === 1 ? '; opened by its id it still shows' : ', and is not heard'}`, async (t) => {
    const at = pc(t, user);
    const clients = [at.window, at.phone];
    const session = new TestClient(at.server, { kind: 'owner', agentId: OTTO });
    for (const client of [...clients, session]) await client.call('events.subscribe', { topics: ['chats', `chat:${at.mine.id}`, `chat:${at.theirs.id}`] });
    for (const { id } of [at.mine, at.theirs]) at.chats.send({ conversationId: id, authorId: OTTO, authorKind: 'agent', body: 'done' });
    await settle();
    const rows = (client: TestClient) => new Set(client.events('conversation.upserted').map((event) => (event.data as { id: string }).id));
    const lines = (client: TestClient) => client.events('message.created').map((event) => (event.data as Message).conversationId).sort();
    const both = [at.mine.id, at.theirs.id].sort();
    for (const client of clients) {
      assert.deepEqual(rows(client), new Set([at.mine.id]));
      assert.deepEqual(lines(client), user === 1 ? both : [at.mine.id]);
    }
    assert.deepEqual(lines(session), both, 'an agent\'s own session hears what it did before');
  });
}

test('the agent itself finds, reads and answers both CEOs\' chats, on either one\'s PC', async (t) => {
  for (const user of [1, 2] as const) {
    const at = pc(t, user);
    const session = new TestClient(at.server, { kind: 'owner', agentId: OTTO });
    const { id } = at.theirs;
    const ids = await listed(session);
    assert.deepEqual([user, ids.includes(at.mine.id), ids.includes(id), await code(session, 'chats.get', { id })], [user, true, true, undefined]);
    assert.equal((await session.call<Message[]>('messages.list', { conversationId: id })).length, 2);
    assert.equal(await code(session, 'messages.send', { conversationId: id, body: 'The invoice is paid' }), undefined);
    const last = at.chats.messages(id).at(-1);
    assert.deepEqual([last?.authorId, last?.body], [OTTO, 'The invoice is paid']);
  }
});

test('with one CEO no chat is held back, whichever device it was made on, an employee\'s neither', async (t) => {
  for (const users of [[FIRST], [FIRST, { ...SECOND, role: 'member' as const }]]) {
    const at = pc(t, 1, users);
    const old = ['1.1.7', '2.2.7', '1.9.7'].map((id) => at.chats.create({ id, agentIds: [OTTO], createdBy: 'human' }).id);
    const ids = await listed(at.window);
    assert.deepEqual(old.filter((id) => !ids.includes(id)), []);
    assert.equal(ids.includes(at.theirs.id), users.length === 1, 'one marked as hers while she was a CEO stays hers');
    for (const id of old) assert.deepEqual([id, await code(at.window, 'messages.send', { conversationId: id, body: 'hello' })], [id, undefined]);
  }
});
