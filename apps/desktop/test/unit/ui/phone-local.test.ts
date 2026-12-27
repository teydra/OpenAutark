// A phone's page reads only its local store (phone-local 02.12.2026; the CEO 14.12.2026: messages are stored on the device
// and new ones appended): the phone pulls a PC's change list (ui/pwa/units.ts), and the page's chats with their summaries,
// each chat's lines, the tasks and the agents come from that store (ui/pwa/local-page.ts, the per-kind step
// ui/pwa/unit-views.ts) – the same views the PC makes of the same rows, a line's place by its time. A line on its way is
// replaced by the PC's row with its id when the phone links again; nothing falls out but the lines the PC removed as old; a
// reload shows everything without a call; the one store (ui/pwa/device-copy.ts) keeps no list of its own there and forgets the rows on 4403.
// Owns: these assertions. Never: a real channel or IndexedDB (the rig's net and a map).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { makePc, Net, record, settle, type Pc } from '../devices/sync-net.ts';
import { PhoneUnits, type Ask, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import type { FeedPage } from '../../../src/shared/api/methods-receipts.ts';
import { isGoneScreen } from '../../../src/ui/lib/router.ts';
import { LocalPage } from '../../../src/ui/pwa/local-page.ts';
import { APP_KEY, COPY_VERSION, keepDeviceCopy, restoreDeviceCopy, type AppCopy, type CopyStore } from '../../../src/ui/pwa/device-copy.ts';
import { keepPhoneStore } from '../../../src/ui/pwa/install.ts';
import { readLocal } from '../../../src/ui/lib/local-store.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { negotiated, session } from '../../../src/ui/lib/session.ts';
import { allAgents, cachedAt, conversationMap, conversations, forgetChat, loadMessages, loadOlder, loaded, markRead, messages, messagesFor, putMessage, settings } from '../../../src/ui/lib/store.ts';
import { dropTask, taskViews } from '../../../src/ui/lib/task-map.ts';
import { oldRemoved, removeOldLines } from '../../../src/runtime/chat/old-lines.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { newId, SYSTEM_ID } from '../../../src/shared/ids.ts';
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

/** What the phone asks `pc` for, as it travels. */
const askOf = (pc: Pc, pages: FeedPage[] = []) => async (ask: Ask): Promise<FeedPage> => {
  const page = JSON.parse(JSON.stringify(await pc.sync.core.serve(ask, 'dev_phone'))) as FeedPage;
  pages.push(page);
  return page;
};

/** The owner's phone on `net` (device 2 of user 1): it pulls when the PC says something changed. */
function phoneOn(net: Net, pc: Pc, backend: UnitBackend, pages?: FeedPage[]): PhoneUnits {
  const units = new PhoneUnits(backend, askOf(pc, pages));
  const handlers = new Map([['feed.changed', async () => { await units.pull(); return { ok: true }; }]]);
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
function asPhone(t: TestContext) {
  const calls: Array<[string, unknown]> = [];
  blank(); readLocal(true);
  negotiated.value = session.value = { kind: 'device', device: 'dev_phone', secure: true, allowedMethods: ['chats.markRead'], chatRefs: true };
  t.mock.method(rpc, 'call', async (method: string, params?: unknown) => { calls.push([method, params]); throw new Error('no call here'); });
  t.after(() => { negotiated.value = null; readLocal(false); blank(); });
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
  a.h.clock.advance(15 * DAY);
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
  const { a, chat, task } = office(net);
  const units = phoneOn(net, a, memoryBackend());
  a.sync.core.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  assert.equal(await page.start(), 1, 'one chat with lines');

  // A remote removal arrives as a unit, not a person.removed event on this device.
  page.apply([{ k: 'people', id: 'per_invited', s: null }]);
  assert.ok(isGoneScreen({ view: 'team', personId: 'per_invited' }), 'Back skips the removed invitation');

  const pc = a.h.chats.summary(chat.id);
  const shown = conversationMap.peek().get(chat.id)!;
  assert.equal(shown.title, pc.title);
  assert.deepEqual(shown.members.map((member) => member.memberId), pc.members.map((member) => member.memberId), 'the members as chats.list gives them');
  assert.equal(shown.unread, pc.unread, 'unread after the read mark, as the PC counts');
  assert.equal(shown.unread, 1);
  assert.equal(shown.importantUnread, pc.importantUnread);
  assert.equal(shown.openTasks, pc.openTasks, 'its open tasks');
  assert.equal(shown.lastMessageAt, pc.last?.createdAt, 'the newest line\'s time');
  assert.deepEqual(lines(chat.id).map((line) => line.body), a.h.chats.messages(chat.id).map((line) => line.body), 'every line in the PC\'s order, old ones too');
  assert.ok(lines(chat.id).every((line) => line.seq === line.createdAt), 'a line\'s place on the phone is its time (a PC\'s seq is that PC\'s own)');
  assert.equal(taskViews.peek().get(task.id)?.title, 'Review the draft');
  assert.equal(taskViews.peek().get(task.id)?.rev, a.h.tasks.get(task.id)?.rev);
  assert.deepEqual(allAgents.peek().find((one) => one.id === 'ag_mara'), new AgentRepo(a.h.db).get('ag_mara'), 'the agent as the PC reads its row');

  // A new line on the PC arrives as a row: the list and the summary follow.
  a.h.clock.advance(1_000);
  a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'One more thing' });
  await settle();
  assert.equal(lines(chat.id).at(-1)?.body, 'One more thing');
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 2);
  // Reading it: one call, naming the newest line by its id; the PC's read mark comes back as a unit and clears the count.
  await markRead(chat.id).catch(() => undefined);
  const newest = lines(chat.id).at(-1)!;
  assert.ok(shown.chatRef);
  assert.deepEqual(calls, [['chats.markRead', { id: chat.id, chatRef: shown.chatRef, messageId: newest.id }]], 'no call loads anything – the one call is the action');
  a.h.chats.markRead(chat.id, 'human', a.h.chats.message(newest.id)!.seq);
  await settle();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 0, 'the read mark arrived as a unit');
});

// 26.12.2026: the phone's Team activity lists a task's room two agents write in – by the PC's rule, over its own lines.
test('a task\'s room is shared on the phone when it is on the PC: with the second agent\'s line', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a } = office(net);
  const tom = agent('ag_tom', 'Tom', { deviceId: 'dev_a' });
  a.h.org.add(tom);
  new AgentRepo(a.h.db).save(tom);
  const task = a.h.tasks.create({ title: 'Cut the launch video', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_mara' });
  a.h.chats.create({ id: task.id, title: '', agentIds: ['ag_tom', 'ag_mara'], humans: false, createdBy: 'ag_mara' }); // the task's room (tasks/thread.ts)
  const say = (authorId: string) => { a.h.clock.advance(1_000); a.h.chats.send({ conversationId: task.id, authorId, authorKind: 'agent', body: `A line from ${authorId}` }); };
  say('ag_tom');
  const units = phoneOn(net, a, memoryBackend());
  await units.pull();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  const both = () => [conversationMap.peek().get(task.id)?.shared, a.h.chats.summary(task.id).shared];
  assert.equal(conversationMap.peek().get(task.id)?.task, true);
  assert.deepEqual(both(), [undefined, undefined], 'one agent wrote');
  say('ag_mara');
  await units.pull();
  assert.deepEqual(both(), [true, true]);
  assert.equal(conversationMap.peek().get(task.id)?.displayTitle, task.title);
});

// FCMXDOK0 (08.12.2026): "when I go into the chat and come out again, the 1 is still there; on the laptop it's gone" – the
// phone showed its read only once the PC's 'reads' unit came back, and its sync link is often down for minutes.
test('a chat read on the phone shows 0 there at once – also while the sync link is down; the PC gets the mark, and its unit changes nothing', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat } = office(net);
  const units = phoneOn(net, a, memoryBackend());
  a.sync.core.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  assert.equal(conversationMap.peek().get(chat.id)?.unread, 1, 'Mara\'s draft is unread');
  a.sync.core.offline('dev_phone'); // the link broke ("The phone did not answer in time"); the call still reaches the PC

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

  a.sync.core.online('dev_phone');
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
  a.sync.core.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  a.sync.core.offline('dev_phone');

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

  a.sync.core.online('dev_phone');
  await settle();
  const after = lines(chat.id);
  assert.equal(after.filter((line) => line.id === id).length, 1, 'one line, not two');
  assert.equal(after.find((line) => line.id === id)?.state, 'final', 'the PC\'s row replaced the line on its way');
  assert.equal(after.at(-1)?.body, 'Sent', 'what came while the phone was away is there, in its place');
  assert.deepEqual(calls, [], 'no page was asked for');
});

test('nothing falls out of the store: a year without a link, then only the new line travels and is appended to what the phone has', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat, task } = office(net);
  const done = a.h.tasks.create({ title: 'Old errand', assigneeKind: 'human', createdBy: 'human' });
  a.h.tasks.finish(done.id, { status: 'done', summary: 'Done' }, 'human');
  const pages: FeedPage[] = [];
  const units = phoneOn(net, a, memoryBackend(), pages);
  a.sync.core.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  const held = lines(chat.id).map((line) => line.body);
  assert.ok(held.includes('weeks ago'));

  a.sync.core.offline('dev_phone');
  a.h.clock.advance(365 * DAY);
  a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: 'A year later' });
  await settle();
  assert.deepEqual(lines(chat.id).map((line) => line.body), held, 'offline: the phone shows what it has');

  const before = pages.length;
  a.sync.core.online('dev_phone');
  await settle();
  assert.deepEqual(lines(chat.id).map((line) => line.body), [...held, 'A year later'], 'appended – nothing twice, nothing gone');
  assert.deepEqual(pages.slice(before).flatMap((one) => one.rows).filter((row) => row.k === 'messages').map((row) => row.s?.body), ['A year later'], 'nothing old is sent again');
  assert.ok(taskViews.peek().has(done.id), 'a task finished a year ago is still there');
  assert.ok(taskViews.peek().has(task.id));
});

test('what the PC removed as old meanwhile goes on the phone too, from the page and the store; a reload and the next pull do not bring it back', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat } = office(net);
  const backend = memoryBackend();
  const units = phoneOn(net, a, backend);
  a.sync.core.online('dev_phone');
  await settle();
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await page.start();
  a.sync.core.offline('dev_phone');

  // While the phone is away: ten more lines, the chat gets a time, and the first three lines are too old.
  a.h.chats.markRead(chat.id, 'human', a.h.chats.messages(chat.id).at(-1)!.seq);
  a.h.clock.advance(20 * DAY);
  const news = Array.from({ length: 10 }, (_, n) => {
    a.h.clock.advance(1_000);
    return a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: `Day ${n}` });
  });
  a.h.chats.update(chat.id, { settings: { keep: 'week' } }, 'human');
  a.h.clock.advance(2 * DAY);
  await removeOldLines(a.h.services);
  const left = a.h.chats.messages(chat.id).map((line) => line.body);
  assert.deepEqual(left, news.map((line) => line.body), 'the PC holds the last ten');

  a.sync.core.online('dev_phone');
  await settle();
  assert.equal(lines(chat.id).length, left.length + 4, 'the change list alone does not tell the phone');
  assert.equal((backend.data.get('units.pos') as { retry?: unknown }).retry, undefined, 'and a line without its row is not asked for again and again');
  const told: Array<{ gone: number; shown: number }> = [];
  const stop = units.onChange((changes) => told.push({ gone: changes.filter((one) => one.k === 'messages' && one.s === null).length, shown: lines(chat.id).length }));
  for (const one of oldRemoved(a.h.db)) await page.dropOld(one.conversationId, one.before, one.chatRef);
  stop();
  assert.deepEqual(told, [{ gone: 4, shown: left.length + 4 }], 'whoever keeps something of a line hears of all at once, while the page still has them');
  assert.deepEqual(lines(chat.id).map((line) => line.body), left);
  assert.equal(conversationMap.peek().get(chat.id)?.unread, a.h.chats.summary(chat.id).unread, 'unread as the PC counts');

  page.stop();
  blank();
  const again = new LocalPage(new PhoneUnits(backend, askOf(a)));
  t.after(() => again.stop());
  await again.start();
  await again.units.pull();
  assert.deepEqual(lines(chat.id).map((line) => line.body), left, 'a new page on the same store');
});

test('the event of the chat on the screen takes the old messages out of the page and the store at once', async (t) => {
  asPhone(t);
  const heard = new Map<string, (data: never) => void>();
  t.mock.method(rpc, 'on', (event: string, fn: (data: never) => void) => { heard.set(event, fn); return () => { heard.delete(event); }; });
  const net = new Net();
  const { a, chat } = office(net);
  const backend = memoryBackend();
  const page = new LocalPage(phoneOn(net, a, backend));
  a.h.bus.on('messages.oldRemoved', (event) => heard.get('messages.oldRemoved')?.(event as never));
  a.sync.core.online('dev_phone');
  await page.start();
  for (let n = 0; n < 10; n += 1) { a.h.clock.advance(1_000); a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: `Day ${n}` }); }
  a.h.chats.markRead(chat.id, 'human', a.h.chats.messages(chat.id).at(-1)!.seq);
  await settle();
  assert.equal(lines(chat.id).length, 14);

  a.h.clock.advance(40 * DAY);
  await removeOldLines(a.h.services);
  await settle();
  const left = a.h.chats.messages(chat.id).map((line) => line.body);
  assert.equal(left.length, 10);
  assert.deepEqual(lines(chat.id).map((line) => line.body), left);
  assert.equal([...backend.data.keys()].filter((key) => key.includes('messages')).length, 10, 'its store holds no more either');
  page.stop();
  assert.equal(heard.size, 0);
});

test('a phone that stays linked asks what the PC removed when it comes to the front: an event tells only of the chat on the screen', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat } = office(net);
  const page = new LocalPage(phoneOn(net, a, memoryBackend()));
  t.after(() => page.stop());
  await page.start();
  for (let n = 0; n < 10; n += 1) { a.h.clock.advance(1_000); a.h.chats.send({ conversationId: chat.id, authorId: 'ag_mara', authorKind: 'agent', body: `Day ${n}` }); }
  a.h.chats.markRead(chat.id, 'human', a.h.chats.messages(chat.id).at(-1)!.seq);

  const on = new Map<string, () => unknown>();
  const asked: string[] = [];
  let linked = true;
  t.mock.method(rpc, 'serve', (name: string, fn: () => unknown) => { on.set(name, fn); });
  t.mock.method(rpc, 'onOpen', (fn: () => void) => { on.set('open', fn); return () => undefined; });
  t.mock.method(rpc, 'call', async (method: string) => { asked.push(method); if (!linked) throw new Error('no link'); return oldRemoved(a.h.db); });
  const was = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: 'visible', addEventListener: (name: string, fn: () => void) => { on.set(name, fn); } } });
  t.after(() => { if (was) Object.defineProperty(globalThis, 'document', was); else delete (globalThis as { document?: unknown }).document; });
  const now = async (name: string) => { on.get(name)!(); await settle(); return lines(chat.id).length; };
  keepPhoneStore(page);
  loaded.value = true;
  assert.equal(await now('open'), 14);

  a.h.clock.advance(40 * DAY);
  await removeOldLines(a.h.services);
  assert.equal(await now('feed.changed'), 14, 'news of the PC alone asks nothing');
  assert.deepEqual(asked, ['chats.oldRemoved']);
  linked = false;
  assert.equal(await now('visibilitychange'), 14, 'the question failed');
  linked = true;
  assert.equal(await now('feed.changed'), 10, 'so the next pull asks again');
  await now('feed.changed');
  assert.equal(asked.length, 3);
  assert.deepEqual(lines(chat.id).map((line) => line.body), a.h.chats.messages(chat.id).map((line) => line.body));
});

test('a reload shows everything from the store at once, without a call; the one store keeps no list of its own and forgets the units on 4403', async (t) => {
  const calls = asPhone(t);
  const net = new Net();
  const { a, chat, task } = office(net);
  const backend = memoryBackend();
  const units = phoneOn(net, a, backend);
  a.sync.core.online('dev_phone');
  await settle();
  a.sync.core.offline('dev_phone'); // the page is closed and opened again with no PC around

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
  const page = new LocalPage(new PhoneUnits(backend, askOf(a))); // a new page on the same store
  t.after(() => page.stop());
  const restored = await restoreDeviceCopy(store, page);
  assert.deepEqual(restored, { app: true, chats: 1 });
  assert.equal(settings.peek()?.profile?.name, 'Alex', 'what the list does not carry comes from the snapshot');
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
  assert.equal([...backend.data.keys()].filter((key) => key.startsWith('unit:') || key === 'units.pos').length, 0, 'the rows and the position are gone with the copy');
  rpc.refused.value = null;
  assert.equal(APP_KEY, 'offline-bound-v2');
});

// 16.12.2026 (research 34, A): the rows a broken page saved were never told to the page, and the retry skips them as held.
test('a page of rows that broke off still shows the rows it saved, a removal too; the retry adds the rest', async (t) => {
  asPhone(t);
  const net = new Net();
  const { a, chat, old } = office(net);
  const backend = memoryBackend();
  const units = phoneOn(net, a, backend);
  const page = new LocalPage(units);
  t.after(() => page.stop());
  await units.pull();
  await page.start();
  const bodies = () => lines(chat.id).map((line) => line.body);
  const held = bodies();

  a.h.clock.advance(1_000);
  a.h.chats.removeMessage(old.id, SYSTEM_ID);
  a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'one' });
  const two = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'two' });
  const set = backend.set;
  backend.set = async (key, value) => { if (key === `unit:messages/${two.id}`) throw new Error('write broke'); await set(key, value); };
  await assert.rejects(units.pull(), /write broke/);
  assert.deepEqual(bodies(), [...held.filter((body) => body !== 'weeks ago'), 'one'], 'what was saved shows: the line added, the line removed');

  backend.set = set;
  await units.pull();
  assert.deepEqual(bodies(), [...held.filter((body) => body !== 'weeks ago'), 'one', 'two']);
});

// 16.12.2026 (research 34, B): the six reads shared one Promise.all – one that failed left every chat empty, and the PC
// does not send again what the phone holds.
test('a kind the store could not read is read once more; still failing, it alone stays empty – the chats and lines show', async (t) => {
  asPhone(t);
  t.mock.method(console, 'warn', () => undefined);
  const net = new Net();
  const { a, chat, task } = office(net);
  const backend = memoryBackend();
  const units = phoneOn(net, a, backend);
  await units.pull();
  const entries = backend.entries;
  for (const failures of [1, Infinity]) {
    let left = failures;
    backend.entries = async (prefix) => { if (prefix === 'unit:tasks/' && left-- > 0) throw new Error('read broke'); return entries(prefix); };
    blank();
    const page = new LocalPage(units);
    assert.equal(await page.start(), 1);
    page.stop();
    assert.deepEqual(lines(chat.id).map((line) => line.body), a.h.chats.messages(chat.id).map((line) => line.body), `${failures} failed read(s): every line`);
    assert.deepEqual(conversations.peek().map((one) => one.id), [chat.id]);
    assert.equal(taskViews.peek().has(task.id), failures === 1, 'one failed read is made good; a lasting one empties only its kind');
  }
});
