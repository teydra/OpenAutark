// This device's copy (src/ui/pwa/device-copy.ts, Einfach-Runde 29.11.2026 – the one module that replaced offline-cache.ts,
// chat-copies.ts and the task details' own handling; Sicher-Runde 19.11.2026 D1/D2 for the snapshot): ONE version for every stored
// shape (another version or a broken value is not used, and removed); ONE restore at start – the app snapshot with its task
// details, and every chat (never over a list that has lines or live data); ONE watcher that writes only
// from live data – the snapshot a second after the first live load, and when the page is hidden or left or the connection goes and something changed, a chat's
// lines a second after they changed, never a line on its way – and ONE handler for 4403 (this device was removed): everything
// is forgotten at once and nothing is written until a PC answers again.
// Owns: these assertions only. Never: a real IndexedDB, socket or phone (the store is a fake).

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import {
  APP_KEY, CHAT_PREFIX, COPY_VERSION, applyCopy, currentCopy, keepDeviceCopy, readAppCopy, readChatCopy, restoreDeviceCopy,
} from '../../../src/ui/pwa/device-copy.ts';
import type { AppCopy, ChatCopy, CopyStore } from '../../../src/ui/pwa/device-copy.ts';
import { people } from '../../../src/ui/lib/people.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { can, loadSession, resetSessionLink, session, sessionConfirmed } from '../../../src/ui/lib/session.ts';
import { calendarWindow } from '../../../src/ui/lib/day-store.ts';
import type { UsageSummary } from '../../../src/shared/model/providers.ts';
import { cachedAt, conversations, dropMessage, forgetChat, listIsLive, loaded, loadMessages, messages, messagesFor, putMessage, settings, todos, upsertChat, usage } from '../../../src/ui/lib/store.ts';
import { chatTarget, resolveChat } from '../../../src/ui/lib/chat-target.ts';
import { putTasks, replaceTasks, taskViews } from '../../../src/ui/lib/task-map.ts';
import { draftFor, draftScope, draftText, seedDrafts } from '../../../src/ui/chat/composer/draft.ts';

const task = (id: string, extra: Partial<TaskView> = {}) => ({ id, title: id, status: 'open', assigneeKind: 'human', rev: 1, updatedAt: 1, ...extra }) as unknown as TaskView;
const openIds = (list: readonly TaskView[]) => list.filter((entry) => entry.status === 'open').map((entry) => entry.id);
const DEVICE = { kind: 'device', chatRefs: true, capabilities: ['todo', 'chat'], secure: true, allowedMethods: ['todos.list', 'chats.list'] };
const line = (conversationId: string, seq: number, extra: Partial<Message> = {}): Message => ({
  id: `${conversationId}_m${seq}`, conversationId, seq, authorId: 'ag_1', authorKind: 'agent', kind: 'text', body: `line ${seq}`, attachments: [],
  mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000 + seq, ...extra,
});
const lines = (conversationId: string, count: number) => Array.from({ length: count }, (_, index) => line(conversationId, index + 1));
const ids = (conversationId: string) => messagesFor(conversationId).peek().map((message) => message.id);

const ref = (id: string) => 'ref:' + id;
const summary = (id: string) => ({ id, chatRef: ref(id), title: id === 'ch_main' ? 'Manager' : id });
const showChats = (...names: string[]) => { conversations.value = readAppCopy(stored({ conversations: names.map(summary) }))!.conversations; };

function stored(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: COPY_VERSION, at: 1_700_000_000_000, session: DEVICE, settings: { profile: { name: 'Alex' } }, systemInfo: { deviceName: 'Office-PC' },
    scope: 'device:', conversations: [summary('ch_main')], agents: [{ id: 'ag_manager', name: 'Manager' }],
    tasks: [task('ta_todo'), task('ta_open', { assigneeKind: 'agent' }), task('ta_detail', { status: 'done' }), { nope: 1 }], accounts: [], draftScope: 'owner', draftRefs: { ch_main: ref('ch_main') }, drafts: { ch_main: 'Hello' }, secretDrafts: {}, draftFiles: {},
    calendarWindow: { from: 1, to: 2, list: { events: [], agentRuns: [], tz: 'Europe/Vienna', staleSources: [] } },
    ...extra,
  };
}

/** A store in memory: what was written and removed, and what a read gives. */
function fakeStore(over: Partial<CopyStore> = {}): CopyStore & { apps: AppCopy[]; chats: Array<[string, ChatCopy]>; removed: string[]; forgot: number } {
  const out = {
    apps: [] as AppCopy[], chats: [] as Array<[string, ChatCopy]>, removed: [] as string[], forgot: 0,
    readApp: async () => undefined as unknown, readChats: async () => [] as Array<[string, unknown]>,
    writeApp: async (copy: AppCopy) => { out.apps.push(copy); },
    writeChat: async (id: string, copy: ChatCopy) => { out.chats.push([id, copy]); },
    removeChat: async (id: string) => { out.removed.push(id); },
    forget: async () => { out.forgot++; },
  };
  return Object.assign(out, over);
}

function reset(): void {
  loaded.value = false;
  cachedAt.value = null;
  seedDrafts({ draftScope: draftScope(), draftRefs: {} }); // clear this session's untouched fields while their summaries still resolve
  session.value = null;
  settings.value = null;
  conversations.value = [];
  replaceTasks([], false); // no open task any more
  calendarWindow.value = null;
  rpc.status.value = 'connecting';
  rpc.refused.value = null;
}

test('old and differently scoped snapshots cannot seed the current draft', () => {
  for (const draftScope of [undefined, 'person:someone_else', 'owner']) {
    reset();
    const copy = readAppCopy(stored({
      draftScope, drafts: { ch_scoped: 'private' }, draftRefs: { ch_scoped: ref('ch_scoped') }, conversations: [summary('ch_scoped')],
    }))!;
    assert.equal(applyCopy(copy), true);
    assert.equal(draftText('ch_scoped'), draftScope === 'owner' ? 'private' : '');
  }
  reset();
});

test('an unbound draft or one for another pairing never fills the field, even when the chat number matches', () => {
  for (const extra of [{ scope: undefined }, { scope: 'device:other' }, { draftRefs: undefined }, { draftRefs: {} }, { draftRefs: { ch_main: 'old' } }]) {
    reset();
    assert.equal(applyCopy(readAppCopy(stored(extra))!), true);
    assert.equal(draftText('ch_main'), '');
  }
  reset();
});

test('the plans stay at a start without a PC: their last readings are in the copy', () => {
  reset();
  const plan = { accountId: 'acc_1', provider: 'codex', label: 'Work', active: true, weeklyRemainingPercent: 40 } as unknown as UsageSummary;
  usage.value = [plan];
  const copy = readAppCopy(JSON.parse(JSON.stringify(currentCopy(5))))!;
  usage.value = [];
  assert.equal(applyCopy(copy), true);
  assert.deepEqual(usage.value, [plan]);
  assert.deepEqual(readAppCopy(stored())!.usage, [], 'a copy from before has none and still reads');
  usage.value = [];
  reset();
});

test('the people stay at a start without a PC: the own row and the colleagues are in the copy', () => {
  reset();
  const team = [{ id: 'human', name: 'Alex', avatar: { kind: 'initials', value: '' } }, { id: 'per_abcdefgh1', name: 'Kim', avatar: { kind: 'image', value: 'a1' } }] as unknown as typeof people.value;
  people.value = team;
  const copy = readAppCopy(JSON.parse(JSON.stringify(currentCopy(5))))!;
  people.value = [];
  assert.equal(applyCopy(copy), true);
  assert.deepEqual(people.value, team);
  assert.deepEqual(readAppCopy(stored({ people: [{ id: 'per_x' }, 3] }))!.people, [], 'an unusable row is left out');
  people.value = [];
  reset();
});

test('readAppCopy: only a copy of this version with a time; broken parts read as empty; no line of a chat is carried', () => {
  assert.equal(readAppCopy(undefined), null);
  assert.equal(readAppCopy({ ...stored(), v: COPY_VERSION + 1 }), null, 'another shape is not used');
  assert.equal(readAppCopy({ ...stored(), v: 2 }), null, 'the two older versions (snapshot 2, chats 1) are not used any more: one version for all');
  assert.equal(readAppCopy({ ...stored(), at: 'yesterday' }), null);
  assert.equal('briefing' in readAppCopy(stored({ briefing: { counts: 1 } }))!, false, 'a stray briefing is not carried');
  assert.equal('activity' in readAppCopy(stored({ activity: [{ agentId: 'ag_manager', runId: 'r1' }] }))!, false, 'who works is live only: an offline phone never shows "working" from a copy');
  assert.equal('activity' in currentCopy(1), false, 'and it is never written');
  const copy = readAppCopy(stored({ tasks: 'nope', session: { kind: 'stranger' }, calendarWindow: { from: 1 } }))!;
  assert.deepEqual(copy.tasks, []);
  assert.equal(copy.session, null, 'a session that is none is the conservative default');
  assert.equal(copy.calendarWindow, null);
  assert.deepEqual(readAppCopy(stored())!.conversations.map((chat) => chat.id), ['ch_main']);
  assert.deepEqual(readAppCopy(stored())!.tasks.map((view) => view.id), ['ta_todo', 'ta_open', 'ta_detail'], 'one task list; a row without an id is left out');
});

test('readChatCopy: only a copy of this version with a time and a list; unusable lines and lines on their way are left out', () => {
  const good = line('c', 1);
  const chatRef = ref('c');
  assert.equal(readChatCopy(undefined), null);
  assert.equal(readChatCopy(null), null);
  assert.equal(readChatCopy({ v: COPY_VERSION, at: 1, list: [good] }), null, 'no binding');
  assert.equal(readChatCopy({ chatRef: '', v: COPY_VERSION, at: 1, list: [good] }), null);
  assert.equal(readChatCopy({ chatRef, v: COPY_VERSION + 1, at: 1, list: [good] }), null, 'another version is not used');
  assert.equal(readChatCopy({ chatRef, v: 0, at: 1, list: [good] }), null);
  assert.equal(readChatCopy({ chatRef, v: COPY_VERSION, at: 'yesterday', list: [good] }), null);
  assert.equal(readChatCopy({ chatRef, v: COPY_VERSION, at: 1, list: 'nope' }), null);
  const copy = readChatCopy({ chatRef, v: COPY_VERSION, at: 5, list: [good, null, 7, { id: 'x' }, { ...good, seq: 'two' }, { ...good, id: 3 }, { ...good, createdAt: undefined }, line('c', 2), line('c', 3, { state: 'sending' })] })!;
  assert.deepEqual(copy.list.map((message) => message.id), ['c_m1', 'c_m2'], 'only lines with an id, chat, seq and time – and none that is on its way');
  assert.equal(copy.at, 5);
  assert.equal(copy.chatRef, chatRef);
  assert.equal(copy.v, COPY_VERSION);
});

test('restore at start: one call brings the app snapshot (data, session, calendar, task details) and every chat; marked by cachedAt', async () => {
  reset();
  try {
    const entries: Array<[string, unknown]> = [];
    for (let index = 0; index < 42; index++) {
      entries.push([`${CHAT_PREFIX}r${index}`, { chatRef: ref(`r${index}`), v: COPY_VERSION, at: 1000 + index, list: lines(`r${index}`, 2) } satisfies ChatCopy]);
    }
    entries.push([`${CHAT_PREFIX}broken`, { chatRef: ref('broken'), v: 99, at: 9_999, list: lines('broken', 1) }]);
    entries.push([`${CHAT_PREFIX}empty`, { chatRef: ref('empty'), v: COPY_VERSION, at: 9_998, list: [] }]);
    entries.push(['other:key', { chatRef: ref('foreign'), v: COPY_VERSION, at: 9_997, list: lines('foreign', 1) }]);
    messagesFor('r41').value = [line('r41', 9)]; // the newest copy, but this chat already has a line (from the PC)
    const rows = ['ch_main', 'broken', 'empty', 'foreign', ...Array.from({ length: 42 }, (_, index) => `r${index}`)];
    const store = fakeStore({ readApp: async () => stored({ conversations: rows.map(summary) }), readChats: async () => entries });
    const restored = await restoreDeviceCopy(store);
    assert.deepEqual(restored, { app: true, chats: 41 }, 'the snapshot and every chat not already loaded');
    // the snapshot
    assert.equal(loaded.value, true);
    assert.equal(cachedAt.value, 1_700_000_000_000);
    assert.equal(session.value?.kind, 'device');
    assert.equal(can('chats.list'), true, 'the phone keeps its tabs and controls');
    assert.deepEqual(todos.value.map((entry) => entry.id), ['ta_todo']);
    assert.equal(calendarWindow.value?.list.tz, 'Europe/Vienna');
    assert.equal(draftText('ch_main'), 'Hello', 'the saved draft is the field again (composer/draft.ts – no store copy)');
    assert.equal(taskViews.value.get('ta_detail')?.status, 'done', 'a finished task the copy held comes back into the one map');
    // the chats
    assert.deepEqual(ids('r0'), ['r0_m1', 'r0_m2'], 'the chat written longest ago is there too');
    assert.deepEqual(ids('r40'), ['r40_m1', 'r40_m2']);
    assert.deepEqual(ids('r41'), ['r41_m9'], 'lines that are there stay');
    for (const id of ['broken', 'empty', 'foreign']) assert.equal(messages.has(id), false, `${id} is no copy`);
    assert.deepEqual(store.removed, ['broken'], 'a record of another version is removed; another key is never touched');
  } finally { reset(); }
});

test('restore: an old chat copy never appears under a reused number or an unknown address', async () => {
  reset();
  try {
    const rows = ['reused', 'missing', 'mixed'];
    const store = fakeStore({
      readApp: async () => stored({ conversations: [summary('reused'), summary('mixed')] }),
      readChats: async () => rows.map((id): [string, ChatCopy] => [CHAT_PREFIX + id, {
        v: COPY_VERSION, at: 5, chatRef: id === 'mixed' ? ref(id) : 'former:' + id, list: lines(id === 'mixed' ? 'elsewhere' : id, 1),
      }]),
    });
    assert.deepEqual(await restoreDeviceCopy(store), { app: true, chats: 0 });
    for (const id of rows) assert.equal(messages.has(id), false);
  } finally { reset(); }
});

test('restore: storage that fails shows and restores nothing and never throws', async () => {
  reset();
  const failing = fakeStore({ readApp: async () => { throw new Error('blocked'); }, readChats: async () => { throw new Error('blocked'); } });
  assert.deepEqual(await restoreDeviceCopy(failing), { app: false, chats: 0 });
  assert.equal(loaded.value, false);
});

test('a slow restore cannot replace a live session while the rest of the page is loading', async () => {
  reset();
  try {
    const read = Promise.withResolvers<unknown>();
    const restoring = restoreDeviceCopy(fakeStore({ readApp: () => read.promise }));
    const live = await loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [] }));
    assert.equal(loaded.value, false);
    read.resolve(stored()); // the old device session arrives after session.info
    assert.deepEqual(await restoring, { app: false, chats: 0 });
    assert.equal(session.value, live);
    assert.equal(sessionConfirmed(), true, 'queued uploads still have a confirmed connection');
    assert.equal(cachedAt.value, null);
    assert.equal(loaded.value, false);
  } finally { resetSessionLink(); reset(); }
});

/** `who` as session.info gives it, and the scope its copy carries. */
const PHONE_A = { ...DEVICE, device: 'dev_a' }, PHONE_B = { ...DEVICE, device: 'dev_b' };
const personOn = (id: string) => ({ ...DEVICE, kind: 'person', person: { id }, device: 'dev_a' });
const signIn = (who: object) => loadSession(async () => ({ ...who }) as SessionInfo);
async function copyOf(who: object): Promise<Record<string, unknown>> {
  await signIn(who);
  const { scope } = currentCopy(1);
  resetSessionLink();
  reset();
  return stored({ session: who, scope });
}

test('session.info answered, then the connection went before the rest came: the same pairing\'s copy fills the page and the answer\'s session stays', async () => {
  for (const reopened of [false, true]) {
    try {
      const copy = await copyOf(PHONE_A), chat = `won_${reopened}`;
      copy.conversations = [summary('ch_main'), summary(chat)];
      const read = Promise.withResolvers<unknown>();
      const chats: Array<[string, unknown]> = [[CHAT_PREFIX + chat, { chatRef: ref(chat), v: COPY_VERSION, at: 5, list: lines(chat, 2) }]];
      const restoring = restoreDeviceCopy(fakeStore({ readApp: () => read.promise, readChats: async () => chats }));
      const live = await signIn(PHONE_A);
      settings.value = { profile: { name: 'Newer' } } as unknown as ReturnType<typeof settings.peek>; // an event brought it before the connection went
      rpc.status.value = 'closed';
      if (reopened) resetSessionLink(); // the next socket opened and has no answer yet
      read.resolve(copy);
      assert.deepEqual(await restoring, { app: true, chats: 1 });
      assert.equal(session.value, live, 'the object the PC confirmed, not the copy\'s');
      assert.equal(sessionConfirmed(), !reopened, 'the copy confirms nothing by itself');
      assert.deepEqual(conversations.value.map((row) => row.id), ['ch_main', chat]);
      assert.deepEqual(ids(chat), [`${chat}_m1`, `${chat}_m2`]);
      assert.equal(draftText('ch_main'), 'Hello');
      assert.equal(settings.value?.profile?.name, 'Newer', 'what came live is not covered');
      assert.equal(loaded.value, true);
      assert.equal(cachedAt.value, 1_700_000_000_000, 'shown as the copy until a live load replaces it');
    } finally { resetSessionLink(); reset(); }
  }
});

test('beside a live session no copy of another pairing or person shows, nor one that does not say whose it is – and none of its chats', async () => {
  const cases: Array<[string, object, Record<string, unknown> | undefined, boolean, string?]> = [
    ['another device', PHONE_B, await copyOf(PHONE_A), false],
    ['another person', personOn('per_b'), await copyOf(personOn('per_a')), false],
    ['a person after the owner on the same device', personOn('per_a'), await copyOf(PHONE_A), false],
    ['a copy without a session', PHONE_A, stored({ session: null }), false],
    ['no snapshot: its chats say nothing about whose they are', PHONE_A, undefined, false],
    ['a copy from before, of another device', PHONE_B, stored({ session: PHONE_A, scope: undefined }), false],
    ['a copy from before that names no device', PHONE_A, stored({ scope: undefined }), false],
    ['a copy from before, of the same device', PHONE_A, stored({ session: PHONE_A, scope: undefined }), true],
    ['a bound copy of the same device', PHONE_A, await copyOf(PHONE_A), true, 'Hello'],
  ];
  for (const [index, [name, who, copy, shows, expectedDraft = '']] of cases.entries()) {
    const chat = `whose_${index}`;
    const snapshot = copy ? { ...copy, conversations: [summary('ch_main'), summary(chat)] } : undefined;
    try {
      const live = await signIn(who);
      const store = fakeStore({ readApp: async () => snapshot, readChats: async () => [[CHAT_PREFIX + chat, { chatRef: ref(chat), v: COPY_VERSION, at: 5, list: lines(chat, 1) }]] });
      assert.deepEqual(await restoreDeviceCopy(store), { app: shows, chats: shows ? 1 : 0 }, name);
      assert.equal(session.value, live, name);
      assert.equal(messages.has(chat), shows, name);
      assert.deepEqual(conversations.value.map((row) => row.id), shows ? ['ch_main', chat] : [], name);
      assert.equal(draftText('ch_main'), expectedDraft, name);
      assert.equal(loaded.value, shows, name);
    } finally { resetSessionLink(); reset(); }
  }
});

test('a late browser read fills the history behind a live summary, even when the watcher flushed first; a second offline start keeps it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const earlyFlush of [false, true]) {
    reset();
    const id = 'slow_' + earlyFlush;
    const app = await copyOf(PHONE_A);
    app.conversations = [summary(id)];
    const read = Promise.withResolvers<Array<[string, unknown]>>();
    const store = fakeStore({ readApp: async () => app, readChats: () => read.promise });
    const restoring = restoreDeviceCopy(store);
    const stop = keepDeviceCopy({ store });
    try {
      await signIn(PHONE_A);
      showChats(id);
      rpc.status.value = 'open';
      loaded.value = true;
      putMessage(line(id, 70, { body: 'edited' }), true, false); // chats.list last
      if (earlyFlush) {
        putMessage(line(id, 5, { body: 'edited before the read' })); // below the current floor
        dropMessage(id, id + '_m6');
        putMessage(line(id, 71), true);
        t.mock.timers.tick(1000);
        assert.equal(store.chats.length, 0, 'not over an unread copy');
      }
      read.resolve([[CHAT_PREFIX + id, { v: COPY_VERSION, at: 1, chatRef: ref(id), list: lines(id, 70) }]]);
      assert.deepEqual(await restoring, { app: false, chats: 1 });
      assert.equal(listIsLive(id), false, 'a page is still needed for the mixed sequence numbers');
      assert.equal(ids(id).length, 70);
      t.mock.timers.tick(1000);
      rpc.status.value = 'closed';
      assert.equal(store.chats.length, 1);
      assert.equal(store.apps.length, 1);
    } finally { stop(); resetSessionLink(); reset(); forgetChat(id); }
    try {
      const disk = fakeStore({
        readApp: async () => store.apps[0],
        readChats: async () => [[CHAT_PREFIX + id, store.chats[0][1]]],
      });
      assert.deepEqual(await restoreDeviceCopy(disk), { app: true, chats: 1 });
      const list = messagesFor(id).peek();
      assert.equal(list.length, 70);
      assert.equal(list[0].seq, 1);
      assert.equal(list.find((row) => row.seq === 70)?.body, 'edited');
      if (earlyFlush) {
        assert.equal(list[4].body, 'edited before the read');
        assert.equal(list.some((row) => row.seq === 6), false);
        assert.equal(list.at(-1)?.seq, 71);
      }
    } finally { forgetChat(id); reset(); }
  }
});

test('a chat that came live before the list keeps its header over the copy, when its number was another chat\'s and when it had another number', async () => {
  const app = await copyOf(PHONE_A);
  app.conversations = ['reused_n', 'moved_from', 'still_n'].map(summary);
  const read = Promise.withResolvers<Array<[string, unknown]>>();
  const restoring = restoreDeviceCopy(fakeStore({ readApp: async () => app, readChats: () => read.promise }));
  try {
    await signIn(PHONE_A);
    const live = (id: string, chatRef: string) => upsertChat({ ...summary(id), chatRef, title: 'live ' + id, last: line(id, 9, { body: 'live' }) } as unknown as Parameters<typeof upsertChat>[0], true, 'live');
    live('reused_n', 'ref:another chat');
    live('moved_to', ref('moved_from'));
    assert.equal(loaded.value, false, 'the list has not come yet');
    read.resolve(['reused_n', 'moved_from', 'still_n'].map((id) => [CHAT_PREFIX + id, { v: COPY_VERSION, at: 1, chatRef: ref(id), list: lines(id, 2) }]));
    assert.deepEqual(await restoring, { app: true, chats: 1 });
    assert.deepEqual(conversations.value.map((row) => [row.id, row.chatRef, row.title]), [
      ['still_n', ref('still_n'), 'still_n'], ['reused_n', 'ref:another chat', 'live reused_n'], ['moved_to', ref('moved_from'), 'live moved_to'],
    ], 'each number and each chat once, the live one');
    assert.deepEqual(messagesFor('reused_n').value.map((row) => row.body), ['live'], 'the line stands under its own chat');
    assert.equal(chatTarget('reused_n')?.chatRef, 'ref:another chat');
    assert.equal(resolveChat(ref('reused_n')), undefined, 'the former chat of this number is not sent to');
    assert.equal(resolveChat(ref('moved_from'))?.conversationId, 'moved_to', 'listed twice it could not be sent to');
    assert.equal(messages.has('moved_from'), false);
    assert.deepEqual(ids('still_n'), ['still_n_m1', 'still_n_m2']);
  } finally {
    for (const id of ['reused_n', 'moved_to', 'moved_from', 'still_n']) forgetChat(id);
    resetSessionLink();
    reset();
  }
});

test('a summary without a unique binding at arrival cannot later claim the cached history', async (t) => {
  reset();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const id = 'unbound';
  const read = Promise.withResolvers<Array<[string, unknown]>>();
  const store = fakeStore({ readApp: async () => stored(), readChats: () => read.promise });
  const restoring = restoreDeviceCopy(store);
  const stop = keepDeviceCopy({ store });
  try {
    loaded.value = true;
    showChats(id, id);
    putMessage(line(id, 71), true, false);
    showChats(id);
    read.resolve([[CHAT_PREFIX + id, { v: COPY_VERSION, at: 1, chatRef: ref(id), list: lines(id, 70) }]]);
    assert.deepEqual(await restoring, { app: false, chats: 0 });
    t.mock.timers.tick(1000);
    assert.deepEqual(ids(id), [id + '_m71']);
    assert.deepEqual(store.chats, []);
    assert.deepEqual(store.removed, []);
  } finally { stop(); forgetChat(id); reset(); }
});

test('a newest page, even an empty one, supersedes an unread chat copy', async (t) => {
  for (const empty of [false, true]) {
    reset();
    const id = 'page_' + empty;
    const result = empty ? [] : [line(id, 71)];
    const call = t.mock.method(rpc, 'call', async () => result);
    try {
      const read = Promise.withResolvers<Array<[string, unknown]>>();
      const restoring = restoreDeviceCopy(fakeStore({ readApp: async () => stored(), readChats: () => read.promise }));
      showChats(id);
      loaded.value = true;
      putMessage(line(id, 70), true, false);
      await loadMessages(id);
      read.resolve([[CHAT_PREFIX + id, { v: COPY_VERSION, at: 1, chatRef: ref(id), list: lines(id, 70) }]]);
      assert.deepEqual(await restoring, { app: false, chats: 0 });
      assert.deepEqual(messagesFor(id).peek(), result);
      assert.equal(listIsLive(id), true);
    } finally { call.mock.restore(); forgetChat(id); reset(); }
  }
});

test('a live load that came first is never covered by the snapshot', () => {
  reset();
  try {
    loaded.value = true;
    putTasks([task('ta_live')]);
    assert.equal(applyCopy(readAppCopy(stored())!), false);
    assert.deepEqual(todos.value.map((entry) => entry.id), ['ta_live']);
    assert.equal(cachedAt.value, null);
  } finally { reset(); }
});

test('the first live load is written a second later, without leaving the page: a reload that loses its write still starts offline with its session', async () => {
  reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const store = fakeStore();
  const stop = keepDeviceCopy({ store, now: () => 42 });
  try {
    applyCopy(readAppCopy(stored())!); // the copy shown at start
    rpc.status.value = 'open';
    mock.timers.tick(5_000);
    assert.equal(store.apps.length, 0, 'the copy itself is never written back');

    cachedAt.value = null; // the live load replaced it
    replaceTasks([[task('ta_live')]], false);
    mock.timers.tick(999);
    assert.equal(store.apps.length, 0);
    mock.timers.tick(1);
    assert.equal(store.apps.length, 1, 'written while the page is in use');
    assert.deepEqual(openIds(store.apps[0].tasks), ['ta_live']);

    replaceTasks([[task('ta_second')]], false);
    mock.timers.tick(60_000);
    assert.equal(store.apps.length, 1, 'once per page: what changes later waits until the page is left or the connection goes');

    stop();
    reset(); // the page starts again, without a PC
    await restoreDeviceCopy(fakeStore({ readApp: async () => JSON.parse(JSON.stringify(store.apps[0])) }), undefined);
    assert.equal(session.value?.kind, 'device', 'the next start knows who it is without a PC');
  } finally { stop(); mock.timers.reset(); reset(); }
});

test('after its first write the snapshot is written from live data only when the page is hidden or left or the connection goes, once per change; never the copy back', () => {
  reset();
  const page = { document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), window: new EventTarget() };
  const before = { document: (globalThis as Record<string, unknown>).document, window: (globalThis as Record<string, unknown>).window };
  Object.assign(globalThis, page);
  const hide = () => { page.document.visibilityState = 'hidden'; page.document.dispatchEvent(new Event('visibilitychange')); };
  const store = fakeStore();
  const stop = keepDeviceCopy({ store, now: () => 42 });
  try {
    applyCopy(readAppCopy(stored())!); // the copy shown at start
    rpc.status.value = 'open';
    hide();
    assert.equal(store.apps.length, 0, 'the copy itself is never written back');

    cachedAt.value = null; // the live load replaced it
    replaceTasks([[task('ta_live')]], false);
    replaceTasks([[task('ta_live'), task('ta_second')]], false);
    assert.equal(store.apps.length, 0, 'nothing is written while the page is in use');
    hide();
    assert.equal(store.apps.length, 1, 'one write for all changes, when the page goes to the background');
    assert.deepEqual(openIds(store.apps[0].tasks), ['ta_live', 'ta_second']);
    assert.equal(store.apps[0].at, 42);
    assert.equal(store.apps[0].session?.kind, 'device');
    page.window.dispatchEvent(new Event('pagehide'));
    assert.equal(store.apps.length, 1, 'nothing changed since: no second write');
    replaceTasks([[task('ta_third')]], false);
    page.window.dispatchEvent(new Event('pagehide'));
    assert.equal(store.apps.length, 2, 'leaving the page writes a change too');

    rpc.status.value = 'closed';
    replaceTasks([], false);
    hide();
    assert.equal(store.apps.length, 2, 'nothing is written while the connection is down');

    rpc.status.value = 'open'; // the PC is back …
    replaceTasks([[task('ta_fourth')]], false);
    rpc.status.value = 'closed'; // … and goes offline while the page shows
    assert.equal(store.apps.length, 3, 'the connection went: what the PC last sent is written at once');
    assert.deepEqual(openIds(store.apps[2].tasks), ['ta_fourth']);
    replaceTasks([], false);
    hide();
    assert.equal(store.apps.length, 3, 'the page put away without the PC writes nothing over it');

    rpc.status.value = 'open';
    replaceTasks([[task('ta_fifth')]], false);
    rpc.refused.value = 4403; // the PC removed this phone: its socket closes with that code
    rpc.status.value = 'closed';
    assert.equal(store.forgot, 1, 'a removed phone keeps no copy');
    rpc.status.value = 'open'; // a refused socket opens before the PC closes it again
    hide();
    assert.equal(store.apps.length, 3, 'and none is written for it again');
  } finally { stop(); Object.assign(globalThis, before); reset(); }
});

test('all of a chat\'s lines are written once, a second after the change – never a line on its way; a forgotten chat loses its copy', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const store = fakeStore();
  showChats('k_a', 'k_b', 'k_c');
  const stop = keepDeviceCopy({ store, now: () => 77 });
  t.after(() => { stop(); mock.timers.reset(); reset(); });
  for (const message of lines('k_a', 70)) putMessage(message, true);
  putMessage(line('k_b', 1), true);
  mock.timers.tick(999);
  assert.equal(store.chats.length, 0, 'nothing is written while lines still come');
  mock.timers.tick(1);
  assert.deepEqual(store.chats.map(([id]) => id).sort(), ['k_a', 'k_b'], 'one write per changed chat, however many lines came');
  const copy = store.chats.find(([id]) => id === 'k_a')![1];
  assert.equal(copy.v, COPY_VERSION);
  assert.equal(copy.at, 77);
  assert.equal(copy.chatRef, ref('k_a'));
  assert.equal(copy.list.length, 70, 'no cap');
  assert.equal(copy.list[0].seq, 1);
  assert.equal(copy.list.at(-1)!.seq, 70);
  assert.deepEqual(store.removed, []);

  putMessage(line('k_b', 2));
  putMessage({ ...line('k_b', 0, { id: 'k_b_sending', authorId: 'human', authorKind: 'human', state: 'sending' }) });
  mock.timers.tick(1_000);
  assert.equal(store.chats.length, 3, 'a later change is written again');
  assert.deepEqual(store.chats[2][1].list.map((message) => message.seq), [1, 2], 'the line on its way is not part of the copy');

  putMessage(line('k_c', 0, { id: 'k_c_sending', state: 'sending' }), true);
  mock.timers.tick(1_000);
  assert.equal(store.chats.length, 3, 'a chat with only a line on its way writes nothing …');
  assert.deepEqual(store.removed, [], '… and keeps the copy it has');

  forgetChat('k_b');
  mock.timers.tick(1_000);
  assert.deepEqual(store.removed, ['k_b'], 'the chat is gone: so is its copy');
  assert.equal(store.chats.length, 3);
  assert.equal(store.forgot, 0);
});

test('a chat number reused during the write delay never gives the old lines a new reference', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const store = fakeStore();
  showChats('k_changed');
  const stop = keepDeviceCopy({ store });
  t.after(() => { stop(); mock.timers.reset(); reset(); });
  putMessage(line('k_changed', 1), true);
  putMessage(line('k_unknown', 1), true); // no reference at capture
  showChats('k_changed', 'k_unknown');
  conversations.value = conversations.peek().map((row) => row.id === 'k_changed' ? { ...row, chatRef: 'replacement' } : row);
  mock.timers.tick(1_000);
  assert.deepEqual(store.chats, []);
});

test('one handler for 4403: a removed device forgets the snapshot, every chat copy and the task details at once and writes none after it', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const store = fakeStore();
  showChats('k_d');
  const stop = keepDeviceCopy({ store, now: () => 1 });
  t.after(() => { stop(); mock.timers.reset(); reset(); });
  putMessage(line('k_d', 1), true);
  rpc.refused.value = 4403;
  assert.equal(store.forgot, 1, 'everything is dropped at once – one call for the snapshot and the chats');
  mock.timers.tick(2_000);
  assert.equal(store.chats.length, 0, 'the change before the refusal is not written either');
  putMessage(line('k_d', 2));
  mock.timers.tick(2_000);
  assert.equal(store.chats.length, 0, 'none while the device is refused');
  assert.equal(store.apps.length, 0);
  rpc.refused.value = null;
  putMessage(line('k_d', 3));
  mock.timers.tick(1_000);
  assert.deepEqual(store.chats.map(([id]) => id), ['k_d'], 'a PC that answers again gets its copies written again');
});

test('currentCopy holds what the signals hold, the task details too, and reads back as itself', () => {
  reset();
  try {
    replaceTasks([[task('ta_x')]], false);
    session.value = readAppCopy(stored({ session: { ...DEVICE, device: 'dev_typing' } }))!.session;
    showChats('ch_typed');
    draftFor('ch_typed').value = { ...draftFor('ch_typed').peek(), text: 'half a thought' };
    const copy = currentCopy(7);
    assert.deepEqual(copy.drafts, { ch_typed: 'half a thought' }, 'the drafts as their fields hold them');
    assert.equal(copy.v, COPY_VERSION);
    assert.equal(copy.at, 7);
    assert.deepEqual(copy.draftRefs, { ch_typed: ref('ch_typed') });
    assert.deepEqual(openIds(copy.tasks), ['ta_x']);
    assert.deepEqual(readAppCopy(structuredClone(copy)), copy, 'it reads back as itself');
    assert.equal(APP_KEY, 'offline-bound-v2', 'neither legacy snapshot is overwritten');
  } finally { reset(); }
});
