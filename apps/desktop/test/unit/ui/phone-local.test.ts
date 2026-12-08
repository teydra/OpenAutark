// A phone's page reads only its local store (phone-local 02.12.2026; identity-sync §3.7): a PC's sync engine fills the phone's
// window (ui/pwa/units.ts), and the page's chats with their summaries, each chat's lines, the tasks and the agents come from
// those units (ui/pwa/local-page.ts, the per-kind step ui/pwa/unit-views.ts) – the same views the PC makes of the same rows,
// a line's place by its time – and follow every arriving unit; no call loads them. A line on its way is replaced by the
// PC's row with its id when the phone links again; what fell out of the window goes; a reload shows everything without a
// call; the one store (ui/pwa/device-copy.ts) keeps no list of its own there and forgets the units on 4403.
// Owns: these assertions. Never: a real channel or IndexedDB (the rig's net and a map).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { makePc, Net, record, settle, type Pc } from '../devices/sync-net.ts';
import { PhoneUnits, unitHandlers, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { LocalPage } from '../../../src/ui/pwa/local-page.ts';
import { APP_KEY, COPY_VERSION, keepDeviceCopy, restoreDeviceCopy, type AppCopy, type CopyStore } from '../../../src/ui/pwa/device-copy.ts';
import { readLocal } from '../../../src/ui/lib/local-store.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { allAgents, cachedAt, conversationMap, conversations, forgetChat, loadMessages, loadOlder, loaded, markRead, messages, messagesFor, putMessage, settings } from '../../../src/ui/lib/store.ts';
import { dropTask, taskViews } from '../../../src/ui/lib/task-map.ts';
import { WINDOW_MS } from '../../../src/shared/window.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { newId } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';

const DAY = 24 * 60 * 60_000;

/** The phone's IndexedDB as a map (a reload keeps it: a new store and page on the same map). */
function memoryBackend(): UnitBackend & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
}

/** The owner's phone on `net` (device 2 of user 1), answering the PC's sync calls with its store. */
function phoneOn(net: Net, pc: Pc, backend: UnitBackend): PhoneUnits {
  const units = new PhoneUnits(backend, () => pc.h.clock.now());
  const handlers = new Map(Object.entries(unitHandlers(units)).map(([method, handler]) => [method, (params: unknown) => handler(params)]));
  net.pcs.set('dev_phone', { id: 'dev_phone', handlers } as unknown as Pc);
  pc.repo.upsert(record('dev_phone', { kind: 'phone' }));
  pc.numbers.know({ list: 'devices', entry: { n: 2, user: 1, kind: 'phone', name: 'Pixel', key: 'key_dev_phone', commOnly: false, addedAt: pc.h.clock.now() } });
  return units;
}

/** The page's signals as a fresh page has them. */
function blank(): void {
  for (const id of [...messages.keys()]) forgetChat(id);
  conversations.value = [];
  allAgents.value = [];
  for (const id of [...taskViews.peek().keys()]) dropTask(id);
  session.value = null;
  settings.value = null;
  loaded.value = false;
  cachedAt.value = null;
}

/** Inside a phone app, with every call to a PC recorded (and refused: none may be needed). */
function asPhone(t: TestContext): string[] {
  const calls: string[] = [];
  blank();
  readLocal(true);
  t.mock.method(rpc, 'call', async (method: string, params?: unknown) => { calls.push(`${method} ${JSON.stringify(params ?? null)}`); throw new Error('no call here'); });
  t.after(() => { readLocal(false); blank(); });
  return calls;
}

const lines = (chatId: string) => messagesFor(chatId).peek();

/** A PC with an agent, a chat in which the owner read up to Mara's first line, an old line, and a task from the chat. */
function office(net: Net) {
  const a = makePc(net, 'dev_a');
  const mara = agent('ag_mara', 'Mara', { deviceId: 'dev_a' });
  a.h.org.add(mara);
  new AgentRepo(a.h.db).save(mara); // its row: what travels
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  const old = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'weeks ago' });
  a.h.clock.advance(WINDOW_MS + DAY);
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Plan the launch' });
  const read = a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'On it' });
  a.h.clock.advance(1_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Draft is ready', priority: 'important' });
  a.h.chats.markRead(chat.id, 'human', read.seq);
  const task = a.h.tasks.create({ title: 'Review the draft', assigneeKind: 'human', createdBy: 'human', conversationId: chat.id });
  return { a, chat, old, task };
}

test('the page reads its store: the chat with its summary, its lines in order, the task and the agent – as the PC shows them, without a call', async (t) => {
  const calls = asPhone(t);
  const net = new Net();
  const { a, chat, old, task } = office(net);
  const units = phoneOn(net, a, memoryBackend());
  a.sync.engine.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  assert.equal(await page.start(), 1, 'one chat with lines');

  const pc = a.h.chats.summary(chat.id);
  const shown = conversationMap.peek().get(chat.id)!;
  assert.equal(shown.title, pc.title);
  assert.deepEqual(shown.members.map((member) => member.memberId), pc.members.map((member) => member.memberId), 'the members as chats.list gives them');
  assert.equal(shown.unread, pc.unread, 'unread after the read mark, as the PC counts');
  assert.equal(shown.unread, 1);
  assert.equal(shown.importantUnread, pc.importantUnread);
  assert.equal(shown.openTasks, pc.openTasks, 'its open tasks');
  assert.equal(shown.lastMessageAt, pc.last?.createdAt, 'the newest line\'s time');
  const window = a.h.chats.messages(chat.id).filter((line) => line.id !== old.id);
  assert.deepEqual(lines(chat.id).map((line) => line.body), window.map((line) => line.body), 'the lines of the window in the PC\'s order – not the old one (it comes by RPC)');
  assert.ok(lines(chat.id).every((line) => line.seq === line.createdAt), 'a line\'s place on the phone is its time (a PC\'s seq is that PC\'s own)');
  assert.equal(taskViews.peek().get(task.id)?.title, 'Review the draft');
  assert.equal(taskViews.peek().get(task.id)?.rev, a.h.tasks.get(task.id)?.rev);
  assert.deepEqual(allAgents.peek().find((one) => one.id === 'ag_mara'), new AgentRepo(a.h.db).get('ag_mara'), 'the agent as the PC reads its row');

  // A new line on the PC arrives as a unit: the list and the summary follow.
  a.h.clock.advance(1_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'One more thing' });
  await settle();
  assert.equal(lines(chat.id).at(-1)?.body, 'One more thing');
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 2);
  // Reading it: one call, naming the newest line by its id; the PC's read mark comes back as a unit and clears the count.
  await markRead(chat.id).catch(() => undefined);
  const newest = lines(chat.id).at(-1)!;
  assert.deepEqual(calls, [`chats.markRead ${JSON.stringify({ id: chat.id, messageId: newest.id })}`], 'no call loads anything – the one call is the action');
  a.h.chats.markRead(chat.id, 'human', a.h.chats.message(newest.id)!.seq);
  await settle();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 0, 'the read mark arrived as a unit');
});

// FCMXDOK0 (08.12.2026): "when I go into the chat and come out again, the 1 is still there; on the laptop it's gone" – the
// phone showed its read only once the PC's 'reads' unit came back, and its sync link is often down for minutes.
test('a chat read on the phone shows 0 there at once – also while the sync link is down; the PC gets the mark, and its unit changes nothing', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat } = office(net);
  const units = phoneOn(net, a, memoryBackend());
  a.sync.engine.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 1, 'Mara\'s draft is unread');
  a.sync.engine.offline('dev_phone'); // the link broke ("The phone did not answer in time"); the call still reaches the PC

  // The PC's handler (rpc/handlers/chats.ts): the line the phone names, onto its seq there.
  const call = rpc.call as unknown as { mock: { mockImplementation(fn: (method: string, params: { id: string; messageId: string }) => Promise<unknown>): void } };
  call.mock.mockImplementation(async (method, params) => {
    assert.equal(method, 'chats.markRead');
    a.h.chats.markRead(params.id, 'human', a.h.chats.message(params.messageId)!.seq);
    return { ok: true };
  });
  const read = markRead(chat.id);
  await Promise.resolve();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 0, 'the phone\'s list clears at once');
  await read;
  assert.equal(a.h.chats.summary(chat.id).unread, 0, 'the PC has the mark');
  await settle();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 0, 'still 0 while no unit can come');

  a.sync.engine.online('dev_phone');
  await settle();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 0, 'the PC\'s unit names the same line: one mark again');

  // A newer line, read here, but the call fails (offline): the count comes back – the phone never shows read what the PC does not know.
  a.h.clock.advance(1_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'One more thing' });
  await settle();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 1);
  call.mock.mockImplementation(async () => { throw new Error('offline'); });
  await markRead(chat.id).catch(() => undefined);
  await Promise.resolve();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 1, 'a failed read is taken back');
  assert.equal(a.h.chats.summary(chat.id).unread, 1);
});

test('a line written offline stands as one on its way; the next link-up brings the PC\'s row with its id (one line) and what came meanwhile', async (t) => {
  const calls = asPhone(t);
  const net = new Net();
  const { a, chat } = office(net);
  const units = phoneOn(net, a, memoryBackend());
  a.sync.engine.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  a.sync.engine.offline('dev_phone');

  const id = newId('msg', a.h.clock.now());
  const sending: Message = {
    id, conversationId: chat.id, seq: 0, authorId: 'human', authorKind: 'human', kind: 'text', body: 'Send it to the client', attachments: [],
    mentions: [], priority: 'normal', state: 'sending', silent: false, meta: {}, createdAt: a.h.clock.now(),
  };
  putMessage(sending, true, false);
  assert.equal(lines(chat.id).at(-1)?.state, 'sending', 'the line on its way stands last');
  // Meanwhile on the PC: the outbox's line arrives under its own id (another way), and Mara answers.
  a.h.clock.advance(2_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'Send it to the client', clientId: id });
  a.h.clock.advance(1_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'Sent' });
  await settle();
  assert.equal(lines(chat.id).filter((line) => line.id === id).length, 1);
  assert.equal(lines(chat.id).find((line) => line.id === id)?.state, 'sending', 'offline: nothing arrived yet');

  a.sync.engine.online('dev_phone');
  await settle();
  const after = lines(chat.id);
  assert.equal(after.filter((line) => line.id === id).length, 1, 'one line, not two');
  assert.equal(after.find((line) => line.id === id)?.state, 'final', 'the PC\'s row replaced the line on its way');
  assert.equal(after.at(-1)?.body, 'Sent', 'what came while the phone was away is there, in its place');
  assert.deepEqual(calls, [], 'no page was asked for');
});

test('the window: lines and finished tasks that fell out of it go from the store and the page; open work stays', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat, task } = office(net);
  const done = a.h.tasks.create({ title: 'Old errand', assigneeKind: 'human', createdBy: 'human' });
  a.h.tasks.finish(done.id, { status: 'done', summary: 'Done' }, 'human');
  const backend = memoryBackend();
  const units = phoneOn(net, a, backend);
  a.sync.engine.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  assert.ok(taskViews.peek().has(done.id), 'a task finished today is in the window');
  const held = lines(chat.id).length;
  assert.ok(held >= 3);

  a.h.clock.advance(WINDOW_MS + DAY); // two weeks later, without a new line
  const stored = [...backend.data.keys()].filter((key) => key.startsWith('unit:messages/')).length; // this chat's lines and the finished task's room line
  assert.equal(await units.prune(), stored + 1, 'every line and the finished task fell out of the window');
  await settle();
  assert.equal(lines(chat.id).length, 0, 'the page lets them go too');
  assert.ok(!taskViews.peek().has(done.id));
  assert.ok(taskViews.peek().has(task.id), 'open work stays, however old');
  assert.ok(conversationMap.peek().has(chat.id), 'the chat stays (only its lines are windowed)');
  assert.ok(![...backend.data.keys()].some((key) => key.startsWith('unit:messages/')), 'gone from the store as well');
});

test('a reload shows everything from the store at once, without a call; the one store keeps no list of its own and forgets the units on 4403', async (t) => {
  const calls = asPhone(t);
  const net = new Net();
  const { a, chat, task } = office(net);
  const backend = memoryBackend();
  const units = phoneOn(net, a, backend);
  a.sync.engine.online('dev_phone');
  await settle();
  a.sync.engine.offline('dev_phone'); // the page is closed and opened again with no PC around

  blank();
  const snapshot = { v: COPY_VERSION, at: 1_700_000_000_000, session: { kind: 'device', capabilities: ['todo', 'chat'], secure: true, allowedMethods: [] }, settings: { profile: { name: 'Alex' } }, systemInfo: null, conversations: [{ id: 'ch_from_a_browser', title: 'Old copy' }], agents: [], tasks: [], accounts: [], drafts: {}, secretDrafts: {}, draftFiles: {}, calendarWindow: null };
  const written: AppCopy[] = [];
  let forgot = 0;
  const removed: string[] = [];
  const store: CopyStore = {
    readApp: async () => snapshot, readChats: async () => [['chat-lines:ch_old', { v: COPY_VERSION, at: 1, list: [] }]],
    writeApp: async (copy) => { written.push(copy); }, writeChat: async () => { throw new Error('no chat copy in a phone app'); },
    removeChat: async (id) => { removed.push(id); }, forget: async () => { forgot++; },
  };
  const page = new LocalPage(new PhoneUnits(backend, () => a.h.clock.now())); // a new page on the same store
  t.after(() => page.stop());
  const restored = await restoreDeviceCopy(store, page);
  assert.deepEqual(restored, { app: true, chats: 1 });
  assert.equal(settings.peek()?.profile?.name, 'Alex', 'what no unit carries comes from the snapshot');
  assert.deepEqual(conversations.peek().map((one) => one.id), [chat.id], 'the chats are the store\'s – never a list a copy kept');
  assert.ok(lines(chat.id).length >= 3, 'each chat opens with its lines');
  assert.ok(taskViews.peek().has(task.id));
  assert.ok(allAgents.peek().some((one) => one.id === 'ag_mara'));
  assert.deepEqual(calls, [], 'nothing was asked for');
  await settle();
  assert.deepEqual(removed, ['ch_old'], 'a browser\'s chat copies go: the units hold the lines');

  // The one copy writes only what no unit carries, and a removed device forgets the units too.
  const stop = keepDeviceCopy({ store, now: () => 9, phone: page });
  t.after(stop);
  loaded.value = true;
  cachedAt.value = null;
  rpc.status.value = 'open';
  rpc.status.value = 'closed'; // the connection went: the copy is written
  assert.equal(written.length, 1);
  assert.deepEqual([written[0].conversations, written[0].agents, written[0].tasks], [[], [], []], 'no list of its own');
  rpc.refused.value = 4403;
  await settle();
  assert.equal(forgot, 1);
  assert.equal([...backend.data.keys()].filter((key) => key.startsWith('unit:') || key === 'units.seen').length, 0, 'the units and the vector are gone with the copy');
  rpc.refused.value = null;
  assert.equal(APP_KEY, 'offline');
});

test('older lines outside the window come by one call before the oldest line, by its id, and take their place by time; opening a chat asks for nothing', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat, old } = office(net);
  const units = phoneOn(net, a, memoryBackend());
  a.sync.engine.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  const asked: unknown[] = [];
  t.mock.restoreAll();
  t.mock.method(rpc, 'call', async (method: string, params: unknown) => { asked.push({ method, params }); return a.h.chats.messages(chat.id).filter((line) => line.id === old.id); });
  await loadMessages(chat.id); // opening the chat: its lines are here
  assert.deepEqual(asked, [], 'no page for an opened chat');
  const oldest = lines(chat.id)[0];
  assert.equal(await loadOlder(chat.id), 1);
  assert.deepEqual(asked, [{ method: 'messages.list', params: { conversationId: chat.id, before: oldest.id, limit: 60 } }]);
  assert.equal(lines(chat.id)[0].id, old.id, 'the older line stands first');
  assert.equal(lines(chat.id)[0].seq, old.createdAt, 'at its time, like every line on the phone');
});