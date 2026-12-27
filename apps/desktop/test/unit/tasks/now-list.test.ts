// What matters to the owner now, for the phone's bubble (C25, 19.12.2026; runtime/tasks/now.ts, tasks.now): due to-dos and
// unread chats in one list, pressing first; the AI orders it, once per state of the list, and says which news can wait; nothing
// is lost without it.
// Owns: these assertions only. Never: a real model (the decisions are a fake) or the phone's side (BubbleQuickTest.java).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { register as taskCenter } from '../../../src/runtime/rpc/handlers/task-center.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import type { DecisionRequest } from '../../../src/runtime/contracts.ts';
import type { NowList } from '../../../src/shared/model/now-list.ts';
import { peopleRig } from '../people/rig.ts';
import { OWNER, TODO_ONLY, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const HOUR = 3_600_000;

function setup() {
  const f = rpcFixture({ table: createHandlerTable() });
  const now = f.clock.now();
  const todo = (title: string, extra: Record<string, unknown> = {}) =>
    f.tasks.create({ title, notes: '', assigneeKind: 'human', createdBy: 'human', ...extra } as never).id;
  return { ...f, now, todo, phone: new TestClient(f.server, TODO_ONLY), pc: new TestClient(f.server, OWNER) };
}

const list = (client: TestClient, rank?: boolean) => client.call<NowList>('tasks.now', rank ? { rank } : {});
const titles = (found: NowList) => found.rows.map((row) => row.title);

/** The decisions as a fake: each answer names the titles to pick (first, second), 'none' of them, or nothing. */
function ai(f: ReturnType<typeof setup>, answers: Array<[string, string?] | undefined>) {
  const asked: DecisionRequest[] = [];
  (f.services as { decisions: unknown }).decisions = {
    available: () => true,
    decide: async (request: DecisionRequest) => {
      asked.push(request);
      const answer = answers.shift();
      const label = (title?: string) => request.options!.find((option) => title !== undefined && option.includes(title));
      if (!answer) return { confidence: 0, by: 'none' };
      if (answer[0] === 'none') return { confidence: 0.9, by: 'fake', outcome: 'none_fit', none: true };
      const second = label(answer[1]);
      return { choice: label(answer[0]), confidence: 0.9, by: 'fake', ...(second ? { second: { choice: second } } : {}) };
    },
  };
  return asked;
}

test('due to-dos come in the order they press; one for a later day is not in the list', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.todo('Sometime');
  f.todo('Sometime, high', { priority: 1 });
  f.todo('Next week', { at: f.now + 7 * 24 * HOUR });
  f.todo('This evening', { at: f.now + 5 * HOUR });
  f.todo('Asked by an agent', { createdBy: 'system' });
  f.todo('Asked, high', { createdBy: 'system', priority: 1 });
  f.todo('Overdue', { at: f.now - HOUR });
  const found = await list(f.phone);
  assert.deepEqual(titles(found), ['Overdue', 'Asked, high', 'Asked by an agent', 'This evening', 'Sometime, high', 'Sometime']);
  assert.equal(found.ranked, false);
  assert.deepEqual([found.rows[0].late, found.rows[0].at, found.rows[3].late, found.rows[0].tick], [true, f.now - HOUR, undefined, true]);
  assert.deepEqual(found.rows.filter((row) => row.later).map((row) => row.title), ['Sometime'], 'only what has no time and no weight can wait');
  const every = await f.phone.call<NowList>('tasks.now', { all: true });
  assert.deepEqual([titles(every).at(-1), every.rows.at(-1)!.later, every.rows.length], ['Next week', true, 7], 'every open to-do, the planned one last');
});

test('a to-do that asks for an answer cannot be ticked off', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.todo('Which colour?', { createdBy: 'system', widget: { type: 'choice', question: 'Which colour?', options: ['Red', 'Blue'] } });
  assert.deepEqual((await list(f.phone)).rows.map((row) => [row.title, row.tick]), [['Which colour?', undefined]]);
});

test('chats with unread lines are in it with the newest words; important ones press, muted and read ones are left out', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const chat = (title: string) => f.chats.create({ title, agentIds: [], createdBy: 'human' }).id;
  const say = (conversationId: string, body: string, extra: Record<string, unknown> = {}) =>
    f.chats.send({ conversationId, body, authorId: 'ext:mail:Karl', authorKind: 'external', ...extra } as never);
  const news = chat('News'), urgent = chat('Server'), muted = chat('Muted'), read = chat('Read');
  f.chats.update(muted, { settings: { notifications: 'off' } }, 'human');
  say(news, 'The **offer** is here');
  say(urgent, 'Server is down', { priority: 'important' });
  say(muted, 'Nobody needs this');
  say(read, 'Old');
  f.chats.markRead(read, 'human', f.chats.get(read)!.lastSeq);
  f.todo('Today', { at: f.now + HOUR });
  const found = await list(f.phone);
  assert.deepEqual(titles(found).map((title) => title.replace(/^.* · /, '')), ['Server', 'News', 'Today']);
  assert.deepEqual(found.rows.slice(0, 2).map((row) => row.chatRef), [urgent, news].map((id) => f.chats.get(id)!.chatRef));
  assert.deepEqual(found.rows.slice(0, 2).map((row) => [row.kind, row.id, row.words, row.unread, row.important]), [
    ['chat', urgent, 'Server is down', 1, true], ['chat', news, 'The offer is here', 1, undefined],
  ]);
});

test('news in a to-do\'s own room stand in its row, once; urgent ones come first, waiting ones last, archived chats not at all', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const waits = f.todo('Waits for Karl');
  f.tasks.update(waits, { status: 'waiting', waitingOn: { on: 'outside', why: 'Karl answers' }, at: f.now + HOUR }, 'human');
  f.todo('Sometime');
  f.todo('Urgent', { priority: 2 });
  const asked = f.todo('With news'), pressing = f.todo('With an important line');
  const say = (conversationId: string, body: string, priority?: string) =>
    f.chats.send({ conversationId, body, authorId: 'ext:mail:Karl', authorKind: 'external', ...(priority ? { priority } : {}) } as never);
  for (const id of [asked, pressing]) threadOf(f.services, id);
  say(asked, 'I have a question');
  say(pressing, 'Please look now', 'important');
  const muted = f.chats.create({ title: 'Muted', agentIds: [], createdBy: 'human' }).id;
  f.chats.update(muted, { settings: { notifications: 'off' } }, 'human');
  say(muted, 'Really important', 'important');
  const old = f.chats.create({ title: 'Archived', agentIds: [], createdBy: 'human' }).id;
  say(old, 'Nobody looks here');
  f.chats.archive(old);
  const found = (await list(f.phone)).rows;
  assert.deepEqual(found.map((row) => row.title.replace(/^.* · /, '')), ['Urgent', 'With an important line', 'Muted', 'With news', 'Sometime', 'Waits for Karl']);
  assert.deepEqual(found.filter((row) => row.later).map((row) => row.title), ['Sometime', 'Waits for Karl']);
  const row = (id: string) => found.find((one) => one.id === id)!;
  assert.deepEqual([row(asked).kind, row(asked).unread, row(asked).important], ['task', 1, undefined]);
  assert.match(row(asked).words, /I have a question$/);
  assert.equal(row(pressing).important, true);
});

test('a row says when another person reads its chat or gave the to-do', async (t) => {
  const r = peopleRig({ modules: [taskCenter] });
  t.after(r.cleanup);
  const anna = (await r.join('Anna')).person.id;
  const team = r.chats.create({ title: 'Team', agentIds: [], people: [anna], createdBy: 'human' }).id;
  const own = r.chats.create({ title: 'Own', agentIds: ['ag_manager'], createdBy: 'human' }).id;
  for (const id of [team, own]) r.chats.send({ conversationId: id, body: 'Hello', authorId: 'ext:mail:Karl', authorKind: 'external' } as never);
  const todo = (title: string, createdBy: string) => r.tasks.create({ title, notes: '', assigneeKind: 'human', createdBy } as never).id;
  const mine = todo('Mine', 'human'), given = todo('Given', anna);
  const rows = (await list(new TestClient(r.server, TODO_ONLY))).rows;
  assert.deepEqual([team, own, mine, given].map((id) => rows.find((row) => row.id === id)!.people), [true, undefined, undefined, true]);
});

test('the AI chooses the top and hides nothing; its order is there at once the next time, and a change asks it again', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  for (const title of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']) f.todo(title);
  const asked = ai(f, [['Delta', 'Bravo'], ['Echo'], ['Foxtrot'], undefined]);
  assert.deepEqual([titles(await list(f.phone)), asked.length], [['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'], 0], 'the rule answers at once, the AI is not asked');
  const both = await Promise.all([list(f.phone, true), list(f.pc, true)]);
  for (const found of both) assert.deepEqual([titles(found), found.ranked], [['Delta', 'Bravo', 'Echo', 'Alpha', 'Charlie'], true]);
  assert.equal(asked.length, 2, 'two rounds, once for both who asked');
  assert.equal(asked[1].options!.length, 3, 'the second round is about the rest');
  const next = await list(f.phone);
  assert.deepEqual([titles(next).slice(0, 3), next.ranked, asked.length], [['Delta', 'Bravo', 'Echo'], true, 2]);
  f.todo('Foxtrot');
  assert.equal((await list(f.phone)).ranked, false);
  assert.equal(titles(await list(f.phone, true))[0], 'Foxtrot');
});

test('news the AI passes over can wait, what is due or asked never does, and a pick is never held back', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const news = (title: string, extra: Record<string, unknown> = {}) => {
    const id = f.chats.create({ title, agentIds: [], createdBy: 'human' }).id;
    f.chats.send({ conversationId: id, body: 'Hello', authorId: 'ext:mail:Karl', authorKind: 'external', ...extra } as never);
  };
  for (const title of ['Offer', 'Newsletter', 'Digest']) news(title);
  news('Server', { priority: 'important' });
  f.todo('Overdue', { at: f.now - HOUR });
  f.todo('Asked', { createdBy: 'system' });
  f.todo('Idea');
  const waits = (found: NowList) => found.rows.filter((row) => row.later).map((row) => row.title.replace(/^.* · /, '')).sort();
  assert.deepEqual(waits(await list(f.phone)), ['Idea'], 'without the AI news stay in sight');
  ai(f, [['Offer', 'Idea'], ['none']]);
  const found = await list(f.phone, true);
  assert.deepEqual([waits(found), found.ranked, found.rows.length], [['Digest', 'Newsletter'], true, 7]);
  f.todo('Another idea');
  ai(f, [['Offer'], undefined]);
  assert.deepEqual(waits(await list(f.phone, true)), ['Another idea', 'Idea'], 'an answer that broke off holds no news back');
});

test('without a model or an answer the rule\'s order stays, and the next glance asks again', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  f.todo('Alpha');
  f.todo('Bravo');
  let asked = 0;
  (f.services as { decisions: unknown }).decisions = { available: () => false, decide: async () => { asked++; return { confidence: 0, by: 'none' }; } };
  assert.deepEqual([titles(await list(f.phone, true)), (await list(f.phone, true)).ranked, asked], [['Alpha', 'Bravo'], false, 0]);
  (f.services as { decisions: unknown }).decisions = { available: () => true, decide: () => Promise.reject(new Error('gone')) };
  assert.deepEqual(titles(await list(f.phone, true)), ['Alpha', 'Bravo']);
  ai(f, [['Bravo']]);
  assert.deepEqual(titles(await list(f.phone, true)), ['Bravo', 'Alpha']);
});

test('a person of the organisation does not get the owner\'s list', async (t) => {
  const r = peopleRig({ modules: [taskCenter] });
  t.after(r.cleanup);
  const anna = await r.join('Anna');
  assert.equal((await anna.client.request('tasks.now')).error?.code, 'forbidden');
});

test('a phone opens the original task and keeps its room reference even without news', async (t) => {
  const f = setup();
  t.after(f.cleanup);
  const taskId = f.todo('Keep this room');
  const taskCreatedAt = f.tasks.get(taskId)!.createdAt;
  assert.equal((await list(f.phone)).rows[0]?.taskCreatedAt, taskCreatedAt);
  assert.equal((await f.pc.request('chats.thread', { taskId, taskCreatedAt: taskCreatedAt + 1 })).error?.code, 'unavailable');
  const room = await f.pc.call<{ chatRef: string }>('chats.thread', { taskId, taskCreatedAt });
  assert.ok(room.chatRef);
  assert.equal((await list(f.phone)).rows[0]?.chatRef, room.chatRef);
});
