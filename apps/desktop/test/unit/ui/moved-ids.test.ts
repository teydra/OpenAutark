// A PC that joins a company gives what it made before other ids, and an old id such as 1.1.1 then names a chat of the other PC
// (owner 25.12.2026, src/ui/lib/moved-ids.ts, runtime/numbers 'ids.moved'). An open window follows at once: the page, the
// rows, the tasks, the words in a field, a picked file, a line on its way, the tabs beside a chat and a half-filled answer
// stay with their own chat or task.
// Owns: these assertions. Never: a real page or socket (rpc, history and storage are fakes); how the ids move (test/unit/numbers).

import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment, ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { agent } from '../chat/harness.ts';
import { joinToday, makePc, Net, settle } from '../devices/sync-net.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';

const page = { state: null as unknown, hash: '#/chats' };
const kept = new Map<string, string>();
Object.assign(globalThis, {
  indexedDB: {},
  location: { get hash() { return page.hash; } },
  history: { get state() { return page.state; }, replaceState(state: unknown, _title: string, hash: string) { page.state = state; page.hash = hash; }, pushState(state: unknown, _title: string, hash: string) { page.state = state; page.hash = hash; } },
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); }, key: (at: number) => [...kept.keys()][at] ?? null, get length() { return kept.size; } },
});
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
let reading: ((key: string) => Promise<void> | void) | undefined; // a read takes its time: the ids can move before it ends
Object.assign(pageStorage!, {
  async get(key: string) { const found = structuredClone(disk.get(key)); await reading?.(key); return found; },
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { const found = [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); await reading?.(prefix); return found; },
});

const { RpcError, rpc } = await import('../../../src/ui/lib/rpc.ts');
const heard = new Map<string, Array<(payload: unknown) => void>>();
const emit = (name: string, payload: unknown) => { for (const fn of heard.get(name) ?? []) fn(structuredClone(payload)); };
let calls: Array<{ method: string; params: Record<string, unknown> }> = [];
let answer: (params: Record<string, unknown>) => Promise<unknown>;
let reads: ((method: string) => unknown) | undefined; // what a load gets; without it the reload after a move stays on its way
const lost = () => new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' });
Object.assign(rpc, {
  on(name: string, fn: (payload: unknown) => void) { heard.set(name, [...heard.get(name) ?? [], fn]); return () => undefined; },
  onOpen: () => () => undefined, subscribe: () => undefined, unsubscribe: () => undefined,
  async call(method: string, params: Record<string, unknown>) {
    calls.push({ method, params });
    if (reads) return reads(method);
    if (method === 'session.info') return new Promise(() => undefined);
    return method === 'messages.send' ? answer(params) : { ok: true };
  },
});
const store = await import('../../../src/ui/lib/store.ts');
const { route } = await import('../../../src/ui/lib/router.ts');
const { putTask, taskViews, dropTask } = await import('../../../src/ui/lib/task-map.ts');
const { chatPanel, setChatPanel } = await import('../../../src/ui/lib/shell-state.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { queueLine, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { markDictated, takeDraftSpeech } = await import('../../../src/ui/chat/composer/draft-speech.ts');
const { readDraft, writeDraft } = await import('../../../src/ui/blocks/host.ts');
const { openNotes, tabsOf } = await import('../../../src/ui/workspace/pages.ts');
const { chatSpace } = await import('../../../src/shared/api/workspace-browser.ts');
const { stageFile } = await import('../../../src/ui/lib/local-files.ts');
const { readPicked } = await import('../../../src/ui/lib/local-file-store.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };

const clocks = { setTimeout, setInterval }; // wireEvents sets clocks for the day and the to-dos: this file must be able to end
globalThis.setInterval = ((fn: () => void, ms: number) => clocks.setInterval(fn, ms).unref()) as typeof setInterval;
globalThis.setTimeout = ((fn: () => void, ms: number) => clocks.setTimeout(fn, ms).unref()) as typeof setTimeout;
const { wireEvents } = await import('../../../src/ui/lib/store-events.ts');
Object.assign(globalThis, { window: { addEventListener: () => undefined } });
wireEvents();
startChatOutbox();
Object.assign(globalThis, clocks);

const pause = () => new Promise((resolve) => setTimeout(resolve, 10));
const row = (id: string, title: string): ConversationSummary => ({
  id, title, members: [{ memberId: 'human', kind: 'human' }, { memberId: '2.1.1', kind: 'agent' }], settings: {}, createdAt: 0, unread: 0, working: [], lastMessageAt: 1,
} as unknown as ConversationSummary);
const line = (conversationId: string, id: string, body: string): Message => ({
  id, conversationId, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body, attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1,
});
const lines = (id: string): string[] => (store.messages.get(id)?.peek() ?? []).map((message) => message.body);
const open = (id: string) => { page.hash = `#/chat/${id}`; route.value = { view: 'chat', id }; };

/** This PC was 1.1 and is 1.2 now; its phone was 1.2 and is 1.3: an old id is another chat's new one. */
const SOURCES = [['1.1', '1.2'], ['1.2', '1.3'], ['2.1', '7.2']];

beforeEach(() => {
  calls = [];
  reading = undefined;
  kept.delete('wf.idsMoved'); // each test is a move of its own
  answer = async () => { throw lost(); };
  store.conversations.value = [row('1.1.1', 'My own notes'), row('1.2.1', 'From the phone'), row('ch_room', 'Company')];
  store.messages.clear();
  rpc.status.value = 'open';
});

test('the open page, the rows, the agents, the tasks and what a window keeps per chat take the new ids', () => {
  store.allAgents.value = [{ id: '2.1.1', name: 'Own' } as unknown as Agent];
  putTask({ id: '1.1.7', conversationId: '1.1.1', title: 'Water the plants', status: 'open', rev: 1, updatedAt: 1 } as unknown as TaskView);
  store.messagesFor('1.1.1').value = [line('1.1.1', 'msg_1', 'Written before')];
  store.messagesFor('ch_room').value = [line('ch_room', 'msg_2', 'Hello')];
  open('1.1.1');
  page.state = { 'autark-pushed': true, 'autark-settings-work': '#/chat/1.2.1' };
  setChatPanel('1.1.1', 'details');

  emit('ids.moved', { sources: SOURCES });

  assert.deepEqual(store.conversations.value.map((chat) => [chat.id, chat.title]), [['1.2.1', 'My own notes'], ['1.3.1', 'From the phone'], ['ch_room', 'Company']]);
  assert.equal(store.conversations.value[0].members[1].memberId, '7.2.1');
  assert.deepEqual([page.hash, route.value], ['#/chat/1.2.1', { view: 'chat', id: '1.2.1' }]);
  assert.deepEqual(page.state, { 'autark-pushed': true, 'autark-settings-work': '#/chat/1.3.1' });
  assert.equal(chatPanel.value, 'details');
  assert.deepEqual(JSON.parse(kept.get('wf.chatPanels')!), { '1.2.1': 'details' });
  assert.deepEqual(store.allAgents.value.map((one) => one.id), ['7.2.1']);
  assert.deepEqual([...taskViews.value.values()].map((task) => [task.id, task.conversationId]), [['1.2.7', '1.2.1']]);
  assert.deepEqual([lines('1.1.1'), lines('1.2.1'), lines('ch_room')], [[], [], ['Hello']], 'read again under the new id');
  assert.deepEqual(calls.map((call) => call.method), ['session.info'], 'and everything is loaded anew');
  dropTask('1.2.7');
});

test('on a page without an id (Settings) the way back follows too', () => {
  page.hash = '#/settings';
  route.value = { view: 'settings' };
  page.state = { 'autark-pushed': true, 'autark-settings-work': '#/chat/1.1.1', guest: 'a word that is no address' };
  emit('ids.moved', { sources: SOURCES });
  assert.deepEqual([page.hash, page.state], ['#/settings', { 'autark-pushed': true, 'autark-settings-work': '#/chat/1.2.1', guest: 'a word that is no address' }]);
});

test('the tabs beside a chat, a half-filled answer to a task and the mark of spoken words follow, once for all windows', async () => {
  for (const id of ['1.1.1', '1.2.1']) openNotes(id, chatSpace(id));
  writeDraft('task_1.1.5.values', { reason: 'half a page' });
  writeDraft('task_1.2.5.values', { reason: 'of the phone' });
  updateDraft('1.1.9', { text: 'words he spoke' });
  markDictated('1.1.9');
  emit('ids.moved', { sources: SOURCES });
  await pause();
  const notes = (id: string) => tabsOf(chatSpace(id)).map((tab) => (tab as { conversationId?: string }).conversationId);
  assert.deepEqual(['1.1.1', '1.2.1', '1.3.1'].map(notes), [[], ['1.2.1'], ['1.3.1']]);
  const answers = () => ['1.1.5', '1.2.5', '1.3.5'].map((id) => readDraft(`task_${id}.values`));
  assert.deepEqual(answers(), [undefined, { reason: 'half a page' }, { reason: 'of the phone' }]);
  assert.ok(takeDraftSpeech('1.2.9'), 'it still goes out as spoken');
  emit('ids.moved', { sources: SOURCES }); // the next window of this device hears it too
  assert.deepEqual(answers(), [undefined, { reason: 'half a page' }, { reason: 'of the phone' }]);
});

test('a list the PC read before the ids moved is not shown any more', async (t) => {
  let arrive = (): void => {};
  t.after(() => { reads = undefined; });
  const old = store.conversations.value;
  reads = (method) => method === 'chats.list' ? new Promise((resolve) => { arrive = () => resolve(old); }) : method === 'session.info' ? session.peek() : [];
  const loading = store.loadAll();
  await pause();
  reads = undefined;
  emit('ids.moved', { sources: SOURCES });
  arrive();
  await loading;
  assert.deepEqual(store.conversations.value.map((chat) => [chat.id, chat.title]), [['1.2.1', 'My own notes'], ['1.3.1', 'From the phone'], ['ch_room', 'Company']]);
  assert.equal(store.loadError.value, null);
});

test('the words in a field stay in the field of the same chat, and are saved there', async () => {
  const field = draftFor('1.1.1');
  updateDraft('1.1.1', { text: 'half a sent' });
  updateDraft('1.2.1', { text: 'from the phone' });
  emit('ids.moved', { sources: SOURCES });
  await pause();
  assert.equal(draftFor('1.2.1'), field, 'the open field did not lose its draft');
  assert.deepEqual(['1.1.1', '1.2.1', '1.3.1'].map((id) => draftFor(id).peek().text), ['', 'half a sent', 'from the phone']);
  const saved = calls.filter((call) => call.method === 'ui.saveDraft').map((call) => [call.params.conversationId, call.params.text]);
  assert.deepEqual(saved, [['1.2.1', 'half a sent'], ['1.3.1', 'from the phone']]);
});

test('a line on its way goes out in the same chat with its picked file; its words stay as he wrote them', async () => {
  rpc.status.value = 'closed';
  const chip = stageFile(new File(['abc'], 'plan.png', { type: 'image/png' }), { conversationId: '1.1.1' });
  const make = (id: string, attachments: Attachment[]) => ({ id, conversationId: '1.1.1', at: 1, text: '1.1.1', body: '1.1.1', attachments, level: 'normal' as const, mentions: ['2.1.1'], as: 'normal' as const });
  const waiting = [queueLine(make('msg_words', [])), queueLine(make('msg_file', [chip]))];
  await pause();
  assert.deepEqual(lines('1.1.1'), ['1.1.1', '1.1.1']);

  emit('ids.moved', { sources: SOURCES });
  assert.deepEqual([lines('1.1.1'), lines('1.2.1')], [[], ['1.1.1', '1.1.1']], 'at once');
  await pause();
  assert.equal((await readPicked(chip.fileId))?.conversationId, '1.2.1');
  const stored = ['msg_words', 'msg_file'].map((id) => disk.get(`chat:${id}`) as { conversationId: string; mentions: string[]; body: string });
  assert.deepEqual(stored.map(({ conversationId, mentions, body }) => [conversationId, mentions, body]), Array(2).fill(['1.2.1', ['7.2.1'], '1.1.1']), 'a reload finds them there too');
  await Promise.all(waiting);
  for (const id of ['msg_words', 'msg_file']) emit('message.created', line('1.2.1', id, '1.1.1')); // settled: nothing of it is left for the next test
});

test('a line the PC refused under the old id, because the ids moved while it was on its way, goes out again under the new one', async () => {
  let refuse!: (error: unknown) => void;
  answer = () => new Promise((_resolve, reject) => { refuse = reject; });
  const sent = queueLine({ id: 'msg_late', conversationId: '1.1.1', at: 2, text: 'just now', body: 'just now', attachments: [], level: 'normal', mentions: [], as: 'normal' });
  await pause();
  answer = async (params) => line(String(params.conversationId), String(params.clientId), String(params.body));
  emit('ids.moved', { sources: SOURCES });
  refuse(new RpcError({ code: 'not_found', message: 'No such chat' }));
  await sent;
  for (let i = 0; i < 100 && !calls.some((call) => call.params?.conversationId === '1.2.1'); i++) await pause();
  await pause();
  assert.deepEqual(calls.filter((call) => call.method === 'messages.send').map((call) => call.params.conversationId), ['1.1.1', '1.2.1']);
  assert.deepEqual(lines('1.2.1'), ['just now']);
  assert.equal(draftFor('1.1.1').peek().text, '', 'nothing came back to a field');
});

/** Holds the first read of `key` open, moves the ids meanwhile, and lets it end with what storage held before. */
async function movedDuring(key: string, begin: () => void): Promise<void> {
  let go: (() => void) | undefined;
  reading = (one) => one === key && !go ? new Promise<void>((resolve) => { go = resolve; }) : undefined;
  begin();
  for (let i = 0; i < 100 && !go; i++) await pause();
  assert.ok(go, 'the read is under way');
  emit('ids.moved', { sources: SOURCES });
  go();
}

test('a line whose kept copy is being read as the ids move goes out once, and only in its own chat', async () => {
  answer = async (params) => line(String(params.conversationId), String(params.clientId), String(params.body));
  let sent: Promise<boolean> | undefined;
  await movedDuring('chat:msg_read', () => { sent = queueLine({ id: 'msg_read', conversationId: '1.2.1', at: 3, text: 'for the phone', body: 'for the phone', attachments: [], level: 'normal', mentions: [], as: 'normal' }); });
  await sent;
  await pause();
  assert.deepEqual(calls.filter((call) => call.method === 'messages.send').map((call) => call.params.conversationId), ['1.3.1']);
  assert.deepEqual([lines('1.2.1'), lines('1.3.1')], [[], ['for the phone']], '1.2.1 is my own notes now');
  assert.equal(disk.has('chat:msg_read'), false);
});

test('a refused line that comes back to its field as the ids move lands in the field of its own chat', async () => {
  answer = async () => { throw new RpcError({ code: 'forbidden', message: 'No' }); };
  let refused = false;
  const stopped = movedDuring('chat:', () => {
    reading = ((hold) => (key: string) => disk.has('chat:msg_back') && (disk.get('chat:msg_back') as { refused?: string }).refused ? (refused = true, hold(key)) : undefined)(reading!);
    void queueLine({ id: 'msg_back', conversationId: '1.2.1', at: 4, text: 'not for my notes', body: 'not for my notes', attachments: [], level: 'normal', mentions: [], as: 'normal' });
  });
  await stopped;
  for (let i = 0; i < 100 && !draftFor('1.3.1').peek().notSent; i++) await pause();
  assert.ok(refused);
  assert.deepEqual(['1.2.1', '1.3.1'].map((id) => draftFor(id).peek().text.includes('not for my notes')), [false, true]);
});

test('while another PC\'s chats come in after the join, a row always names the chat the PC has under its id', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a', { pageSize: 5 }), b = makePc(net, 'dev_b', { pageSize: 5 });
  a.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_a' }));
  b.h.org.add(agent('ag_own', 'Own', { deviceId: 'dev_b' }));
  for (const pc of [a, b]) createNumbers({ db: pc.h.db, clock: pc.h.clock, stampIds: true });
  for (let i = 1; i <= 6; i++) {
    const { id } = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title: `Chat ${i}` });
    for (let k = 0; k < 3; k++) { a.h.clock.advance(1_000); a.h.chats.send({ conversationId: id, authorId: 'human', authorKind: 'human', body: `Note ${k} of ${i}`, silent: true }); }
  }
  const mine = b.h.chats.create({ agentIds: ['ag_own'], createdBy: 'human', title: 'My own notes' }).id;
  assert.deepEqual([mine, a.h.chats.get(mine)!.title], ['1.1.1', 'Chat 1'], 'two chats, one id');

  store.conversations.value = b.h.chats.list();
  open(mine);
  for (const name of heard.keys()) b.h.bus.on(name as 'ids.moved', (payload: unknown) => emit(name, payload));
  const open_ = () => (route.value as { id: string }).id;
  const wrong: string[] = [];
  let asks = 0, wrote = false;
  const call = b.h.services.devices!.call.bind(b.h.services.devices);
  b.h.services.devices!.call = async (peer: string, method: string, params?: unknown) => {
    if (method === PULL_METHOD) {
      asks++;
      for (const chat of store.conversations.value) if (b.h.chats.get(chat.id)?.title !== chat.title) wrong.push(`${chat.id} ${chat.title}`);
      if (!wrote && b.h.chats.get(mine)) { wrote = true; b.h.chats.send({ conversationId: open_(), authorId: 'human', authorKind: 'human', body: 'Written while it loads' }); }
    }
    return call(peer, method, params);
  };
  joinToday(a, b);
  await settle();

  assert.ok(wrote && asks > 5, `the case came about (${asks} asks)`);
  assert.deepEqual(wrong, []);
  const where = (pc: typeof a) => pc.h.chats.list().filter((chat) => pc.h.chats.messages(chat.id).some((message) => message.body === 'Written while it loads')).map((chat) => chat.title);
  assert.deepEqual([where(b), where(a)], [['My own notes'], ['My own notes']], 'the line is in the chat that was open');
  assert.deepEqual(store.conversations.value.map((chat) => chat.title).sort(), ['Chat 1', 'Chat 2', 'Chat 3', 'Chat 4', 'Chat 5', 'Chat 6', 'My own notes']);
});
