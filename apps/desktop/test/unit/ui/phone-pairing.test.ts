// A phone or browser that is paired anew keeps its storage (24.12.2026). The first start under the new pairing shows nothing of
// the one before, not for one moment, and loses nothing unsent; every other start is as it was. The page is opened here as a
// phone app opens it – the app's mark in the document, the storage in memory (memory-idb.ts) – and `shows` lists what stands
// on it at every change.
// Owns: these assertions (ui/pwa/pairing.ts, its use by pwa/device-copy.ts and workspace/pages.ts). Never: a real page or phone –
// that the apps write the mark is theirs to test (apps/android OwnUiTest, apps/ios UiTests).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effect } from '@preact/signals';
import type { AppCopy, ChatCopy, CopyStore } from '../../../src/ui/pwa/device-copy.ts';
import { memoryIdb } from './memory-idb.ts';

const OLD = 'a'.repeat(32);
const HERE = 'b'.repeat(32);
const PHONE = 'Mozilla/5.0 (Linux; Android 16) AutarkAndroid/1';
const BROWSER = 'Mozilla/5.0 (Linux; Android 16) Chrome/140';

const idb = memoryIdb();
const entries = new Map<string, string>();
const put = (name: string, value: unknown) => { Object.defineProperty(globalThis, name, { configurable: true, writable: true, value }); };
put('localStorage', {
  getItem: (key: string) => entries.get(key) ?? null,
  setItem: (key: string, value: string) => { entries.set(key, value); },
  removeItem: (key: string) => { entries.delete(key); },
  key: (at: number) => [...entries.keys()][at] ?? null,
  get length() { return entries.size; },
});
/** The page's surroundings: what opened it, the mark in its document (null: none), what follows # in its address. */
function opened({ agent = PHONE, mark = null as string | null, hash = '' } = {}): void {
  put('navigator', { userAgent: agent, language: 'en' });
  put('location', { hash });
  put('document', { querySelector: (asked: string) => (asked === 'meta[name="autark-pairing"]' && mark !== null ? { getAttribute: () => mark } : null) });
}
/** Only while a mark is read: the modules under test run without a document, as in their own tests. */
const closed = () => { put('navigator', { userAgent: PHONE, language: 'en' }); Reflect.deleteProperty(globalThis, 'document'); };

type Pairing = typeof import('../../../src/ui/pwa/pairing.ts');
/** The module once more, as another page loads it: each reads its mark once. */
const pairingOf = (page: string) => import(new URL(`../../../src/ui/pwa/pairing.ts?${page}`, import.meta.url).href) as Promise<Pairing>;

opened({ mark: HERE });
const { PAIRING_KEY, holdsCopies, ownCopies, pageMark } = await import('../../../src/ui/pwa/pairing.ts');
closed();
const { APP_KEY, CHAT_PREFIX, COPY_VERSION, idbCopyStore, keepDeviceCopy, restoreDeviceCopy } = await import('../../../src/ui/pwa/device-copy.ts');
const { LocalPage } = await import('../../../src/ui/pwa/local-page.ts');
const { PhoneUnits, idbUnitBackend } = await import('../../../src/ui/pwa/units.ts');
const { calendarWindow } = await import('../../../src/ui/lib/day-store.ts');
const { readLocal } = await import('../../../src/ui/lib/local-store.ts');
const { people } = await import('../../../src/ui/lib/people.ts');
const { tokenMark } = await import('../../../src/ui/lib/refusal.ts');
const { route } = await import('../../../src/ui/lib/router.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { allAgents, cachedAt, conversations, forgetChat, loaded, messages, messagesFor, settings, systemInfo } = await import('../../../src/ui/lib/store.ts');
const { dropTask, taskViews } = await import('../../../src/ui/lib/task-map.ts');
const { draftText, seedDrafts } = await import('../../../src/ui/chat/composer/draft.ts');

const kept = () => JSON.parse(entries.get(PAIRING_KEY) ?? 'null') as unknown;
const keep = (first: string, now: string) => { entries.set(PAIRING_KEY, JSON.stringify({ first, now })); };

const snapshot = (extra: Record<string, unknown> = {}) => ({
  v: COPY_VERSION, at: 1, session: { kind: 'device', capabilities: ['chat'], secure: true, allowedMethods: ['chats.list'] }, settings: { profile: { name: 'Olga' } },
  systemInfo: { deviceName: 'Office-PC' }, conversations: [], agents: [], tasks: [], accounts: [], usage: [],
  people: [{ id: 'human', name: 'Olga', avatar: { kind: 'initials', value: 'O' } }], drafts: { ch_0: 'Olga writes' }, secretDrafts: {}, draftFiles: {}, calendarWindow: null, ...extra,
});
/** Bound snapshot: both the pairing scope and each field's permanent chat are known. */
const scoped = (extra: Record<string, unknown> = {}) => snapshot({ draftScope: 'owner', scope: 'device:', draftRefs: { ch_0: 'garden' }, ...extra });

/** Never sent, or read by its author's start (the snapshots): these stay, whoever is paired. */
const STAYS: Array<[string, unknown]> = [
  ['offline', snapshot()], ['offline-scoped', scoped({ pairing: OLD })], ['chat:cl_1', { id: 'cl_1', body: 'waits for a PC' }], ['draft:ch_0', { text: 'half a line' }], ['take:compose:ch_0', { blob: new Blob(['voice']), at: 1 }],
  ['take-older:compose:ch_0|1:tk_1', { blob: new Blob(['older']), id: 'tk_1', at: 1 }], ['take-attached:compose:ch_0|tk_2', { fileId: 'fil_3', take: { blob: new Blob(['a chip']), id: 'tk_2', at: 2 } }],
  ['take-line:compose:ch_0|chat:cl_1', { recordings: [] }], ['take-lines-indexed', true],
  ['owner-draft:ch_5', { conversationId: 'ch_5', at: 1, rev: 'req_1/1', text: 'not on a PC yet', attachments: [] }], ['person-draft:per_nils:ch_5', { conversationId: 'ch_5', at: 1, rev: 'req_1/2', text: 'a member’s only copy', attachments: [] }],
  ['device-draft:device%3Adev_1:ch_5', { conversationId: 'ch_5', at: 1, rev: 'req_1/3', text: 'typed on a paired phone', attachments: [] }],
  ['draft-answered:owner-draft:ch_5', { rev: 'req_1/0', at: 1 }],
  ['picked/owner/up_1', { blob: new Blob(['a photo']), name: 'garden.jpg', conversationId: 'ch_0', scope: 'owner' }],
  ['taskdraft:line', { text: 'a to-do' }], ['feedback:f1', { text: 'a report' }],
];
const ENTRIES_STAY = { 'wf.token': 'x', 'feedback-draft': 'half a report', 'wf.draft.form': '{}', 'wf.revoked': '1', 'autark.size': '2' };
const ENTRIES_GO = { 'wf.lastChat': 'ch_0', 'wf.workspaceAppTabs': '{}', 'wf.workspaceTab': 'x', 'wf.person': '{}', 'wf.pageState.x': '{}', 'wf.pageState.y': '{}' };

/** Everything the page shows now; read in an effect, it follows. */
const shows = (): string[] => [
  ...(session.value ? ['a session'] : []), ...(settings.value ? ['settings'] : []), ...(systemInfo.value ? ['a PC'] : []), ...(calendarWindow.value ? ['a calendar'] : []),
  ...people.value.map((person) => person.name), ...allAgents.value.map((agent) => agent.name), ...conversations.value.map((chat) => chat.title ?? chat.id),
  ...[...taskViews.value.values()].map((task) => task.title), ...messagesFor('ch_0').value.map((line) => line.body), ...(draftText('ch_0') ? [draftText('ch_0')] : []),
];
const OLGAS = ['a session', 'settings', 'a PC', 'Olga', 'Mara', 'Garden', 'Water it', 'line 0', 'line 1', 'Olga writes'];

function blank(): void {
  seedDrafts({ draftScope: 'owner', draftRefs: {} }); // while her session names whose they are
  loaded.value = false;
  for (const one of [cachedAt, session, settings, systemInfo, calendarWindow]) one.value = null;
  people.value = [];
  allAgents.value = [];
  conversations.value = [];
  for (const id of [...messages.keys()]) forgetChat(id);
  for (const id of [...taskViews.peek().keys()]) dropTask(id);
  seedDrafts({});
}

/** The phone as Olga left it: her chat, its lines, a task, an agent, the first screen her last use wrote, a picture, and what she did not send. */
async function olgasPhone(t: TestContext) {
  const page = () => {
    const one = new LocalPage(new PhoneUnits(idbUnitBackend, async ({ after }) => ({ rows: [], next: after ?? 0, more: false, epoch: 'pc' })));
    t.after(() => one.stop());
    return one;
  };
  t.mock.method(rpc, 'call', async () => { throw new Error('no call here'); });
  t.after(() => { idb.late = undefined; readLocal(false); route.value = { view: 'tasks' }; blank(); closed(); });
  idb.rows.clear();
  entries.clear();
  blank();
  readLocal(true);
  route.value = { view: 'chat', id: 'ch_0' };
  const unit = (kind: string, id: string, s: Record<string, unknown>) => idb.rows.set(`unit:${kind}/${id}`, { l: 1, at: 1, by: 'dev_a', s: { id, created_at: 1, updated_at: 1, ...s } });
  unit('agents', 'ag_mara', { name: 'Mara', role: '', avatar: '{"kind":"initials","value":"MA","color":1}', mode: 'decide', skills: '[]', status: 'active' });
  unit('conversations', 'ch_0', {
    chat_ref: 'garden', title: 'Garden', title_named: 1, space_id: null, created_by: 'human', pinned: 0, settings: '{}', archived_at: null,
    members: ['human', 'ag_mara'].map((id) => ({ member_id: id, kind: id === 'human' ? 'human' : 'agent', role: 'member', read_id: null, joined_at: 1, left_at: null })),
  });
  for (const n of [0, 1]) {
    unit('messages', `msg_${n}`, {
      conversation_id: 'ch_0', chat_ref: 'garden', author_id: 'ag_mara', author_kind: 'agent', kind: 'text', body: `line ${n}`, reply_to: null, run_id: null, task_id: null,
      attachments: '[]', mentions: '[]', priority: 'normal', state: 'final', silent: 0, meta: '{}', created_at: 1 + n, edited_at: null,
    });
  }
  unit('tasks', 'tsk_0', {
    kind: 'todo', title: 'Water it', notes: '', status: 'open', assignee_kind: 'human', assignee_id: null, created_by: 'human', priority: 1, ledger: '{}', sort: 1, rev: 1,
    conversation_id: 'ch_0', completed_at: null, depends_on: '[]', files: '[]',
  });
  const before = page();
  await before.start();
  await before.leave();
  before.stop();
  blank();
  for (const [key, value] of [...STAYS, ['units.pos', { epoch: 'pc', after: { pc: 4 } }], ['devices', []], ['picture:fil_1', { at: 1 }], ['file:fil_2', new Blob(['voice'])], ['file-facts:fil_2', { at: 1 }], ['file-ref:fil_2', { id: 'fil_2' }], ['file-ahead', {}], ['ticks:ch_9', { at: 1, ticks: [['msg_9', 1, 1]] }], ['chat-lines:ch_9', { v: COPY_VERSION, at: 1, list: [] }]] as const) idb.rows.set(key, value);
  for (const [key, value] of Object.entries({ ...ENTRIES_STAY, ...ENTRIES_GO })) entries.set(key, value);
  assert.ok([...idb.rows.keys()].some((key) => key.startsWith('first:')), 'her last use wrote the first screen');
  /** The page opens: what stood on it at any moment, and what stood there when it was drawn. */
  const start = async () => {
    const seen = new Set<string>();
    let drawn: string[] = [];
    const stop = effect(() => { for (const one of shows()) seen.add(one); });
    try { await restoreDeviceCopy(idbCopyStore, page(), () => { drawn = shows(); }); } finally { stop(); }
    return { seen: [...seen], drawn };
  };
  return { start };
}

/** Only what stays is left, each as it was. */
function onlyUnsentIsLeft(): void {
  assert.deepEqual(new Map(idb.rows), new Map(STAYS));
  assert.deepEqual(Object.fromEntries([...entries].filter(([key]) => key !== PAIRING_KEY)), ENTRIES_STAY);
}

test('paired anew: nothing of the person before shows, not for one moment, and what they did not send stays on disk', async (t) => {
  const { start } = await olgasPhone(t);
  keep(OLD, OLD);
  assert.equal(await ownCopies(), true);
  onlyUnsentIsLeft();
  assert.deepEqual(kept(), { first: OLD, now: HERE });
  assert.deepEqual(await start(), { seen: [], drawn: [] });
  assert.equal(session.peek(), null, 'so nothing acts as her either');

  blank();
  assert.equal(await ownCopies(), true);
  assert.deepEqual(await start(), { seen: [], drawn: [] }, 'nor at the start after that, still without a PC');
  onlyUnsentIsLeft();
  idb.rows.set('offline-scoped', scoped());
  blank();
  assert.deepEqual((await start()).seen, [], 'nor from a snapshot without a mark: it is the first pairing\'s');
  idb.rows.delete('offline-scoped');
  blank();
  assert.deepEqual((await start()).seen, [], 'nor from the older one alone');
});

test('a removed phone whose snapshot could not be deleted, paired anew before its next start, shows nothing of it', async (t) => {
  const { start } = await olgasPhone(t);
  for (const left of [scoped({ pairing: HERE }), scoped()]) {
    keep(HERE, HERE);
    idb.rows.set('offline-scoped', left);
    idb.late = (key) => (key === 'delete:offline-scoped' ? Promise.reject(new Error('disk')) : undefined);
    await assert.rejects(idbCopyStore.forget(), /disk/);
    for (let n = 0; n < 10; n += 1) await new Promise((resolve) => { setImmediate(resolve); }); // the others run side by side
    idb.late = undefined;
    assert.equal(idb.rows.get('offline-scoped'), left);
    assert.deepEqual([...idb.rows.keys()].filter((key) => /^(offline$|chat-lines:|picture:|file)/.test(key)), [], 'the rest went all the same');
    // The test page always boots as HERE. Represent the pairing it just left as OLD.
    keep(OLD, OLD);
    if ('pairing' in left) idb.rows.set('offline-scoped', { ...left, pairing: OLD });
    blank();
    assert.equal(await ownCopies(), true);
    assert.deepEqual(await start(), { seen: [], drawn: [] });
  }
});

test('the new pairing keeps its own copies from then on, and its next start shows them', async (t) => {
  const { start } = await olgasPhone(t);
  keep(OLD, OLD);
  await ownCopies();
  idb.rows.set('unit:conversations/ch_0', { l: 1, at: 1, by: 'dev_b', s: {
    id: 'ch_0', chat_ref: 'new', title: 'Project', title_named: 1, space_id: null, created_by: 'human',
    pinned: 0, settings: '{}', archived_at: null, created_at: 1, updated_at: 1, members: [],
  } });
  await idbCopyStore.writeApp(scoped({ draftRefs: { ch_0: 'new' }, settings: { profile: { name: 'Nils' } }, people: [], drafts: { ch_0: 'Nils writes' } }) as unknown as AppCopy);
  assert.equal(await ownCopies(), true);
  assert.deepEqual((await start()).drawn, ['a session', 'settings', 'a PC', 'Project', 'Nils writes']);
  assert.equal(settings.peek()?.profile.name, 'Nils');
});

test('a new pairing leaves the earlier unnamed line untouched', async (t) => {
  await olgasPhone(t);
  const line = (id: string) => ({ id, conversationId: 'ch_0', at: 1, text: 'on its way', attachments: [], secrets: [], level: 'normal', body: 'on its way', mentions: [], as: 'normal' });
  const older = snapshot({ session: { kind: 'person', person: { id: 'per_olga' } } });
  idb.rows.set('offline', older);
  idb.rows.delete('offline-scoped');
  idb.rows.set('chat:msg_1', line('msg_1'));
  keep(OLD, OLD);
  assert.equal(await ownCopies(), true);
  await idbCopyStore.writeApp(scoped({ session: { kind: 'person', person: { id: 'per_nils' } } }) as unknown as AppCopy);
  assert.equal(idb.rows.get('offline'), older, 'the previous snapshot stays untouched');
  assert.deepEqual(idb.rows.get('chat:msg_1'), line('msg_1'));
});

test('a removed phone keeps nothing a PC showed or a file it kept, and still has what was never sent', async (t) => {
  await olgasPhone(t);
  await idbCopyStore.forget();
  assert.deepEqual([...idb.rows.keys()].filter((key) => /^(offline|chat-lines:|picture:|file)/.test(key)), []);
  for (const [key, value] of STAYS) if (!key.startsWith('offline')) assert.equal(idb.rows.get(key), value, key);
});

for (const [name, before, row] of [
  ['the same pairing', { first: HERE, now: HERE }, scoped({ pairing: HERE })],
  ['the same pairing, not the first one here', { first: OLD, now: HERE }, scoped({ pairing: HERE })],
  ['the same pairing, a snapshot from before the marks', { first: HERE, now: HERE }, scoped()],
  ['no mark kept yet (the first start after the update), only the older snapshot: all but the drafts, which name nobody', undefined, undefined],
] as const) {
  test(`${name}: the start shows everything at once, as before, and drops nothing`, async (t) => {
    const { start } = await olgasPhone(t);
    if (before) keep(before.first, before.now);
    if (row) idb.rows.set('offline-scoped', row); else idb.rows.delete('offline-scoped');
    const rows = new Map(idb.rows);
    const wrote = idb.wrote.length;
    assert.equal(await ownCopies(() => assert.fail('nothing goes')), true);
    assert.deepEqual(new Map(idb.rows), rows);
    assert.equal(idb.wrote.length, wrote);
    assert.deepEqual(kept(), before ?? { first: HERE, now: HERE });
    assert.equal(entries.get('wf.lastChat'), 'ch_0');
    assert.deepEqual((await start()).drawn.sort(), OLGAS.filter((one) => row || one !== 'Olga writes').sort());
  });
}

test('stopped while the old copies go: they go whole or not at all, and the next start does it again', async (t) => {
  const { start } = await olgasPhone(t);
  keep(OLD, OLD);
  const rows = new Map(idb.rows);
  idb.late = (key) => (key.startsWith('delete:') ? new Promise(() => undefined) : undefined);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cut = assert.rejects(ownCopies(), /does not answer/);
  for (let n = 0; n < 5; n += 1) await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(new Map(idb.rows), rows, 'not one row alone');
  assert.deepEqual(kept(), { first: OLD, now: OLD }, 'the new mark comes last');
  assert.equal(holdsCopies(), false);
  t.mock.timers.tick(10_000); // and a storage that never answers fails the start: its page says so and tries again (main.tsx)
  await cut;
  t.mock.timers.reset();

  idb.late = undefined;
  assert.equal(await ownCopies(), true);
  onlyUnsentIsLeft();
  assert.deepEqual(await start(), { seen: [], drawn: [] });
});

test('a drop that fails is tried once more; then a phone app\'s start fails, and a browser starts without the copies', async (t) => {
  await olgasPhone(t);
  keep(OLD, OLD);
  let tries = 0;
  const failing = (times: number) => { tries = 0; return async () => { tries += 1; if (tries <= times) throw new Error('disk'); }; };
  await assert.rejects(ownCopies(failing(2)), /disk/);
  assert.deepEqual([tries, kept()], [2, { first: OLD, now: OLD }]);

  opened({ agent: BROWSER });
  entries.set('wf.token', 'new');
  const browser = await pairingOf('browser');
  const warned = t.mock.method(console, 'warn', () => undefined);
  assert.equal(await browser.ownCopies(failing(2)), false);
  assert.equal(warned.mock.callCount(), 1);
  assert.equal(browser.holdsCopies(), false, 'it writes none either');
  assert.deepEqual(kept(), { first: OLD, now: OLD }, 'the next start tries again');
  assert.equal(await browser.ownCopies(failing(1)), true);
  assert.deepEqual([tries, kept()], [2, { first: OLD, now: tokenMark('new') }]);
});

test('a page of an earlier pairing that is still open writes no copies over the new one\'s', async (t) => {
  await olgasPhone(t);
  const older = idb.rows.get('offline');
  const write = async () => {
    idb.wrote.length = 0;
    await idbCopyStore.writeApp(scoped() as unknown as AppCopy);
    await idbCopyStore.writeChat('ch_0', { v: COPY_VERSION, at: 1, chatRef: 'garden', list: [] });
    return [...idb.wrote];
  };
  keep(HERE, 'c'.repeat(32));
  assert.deepEqual(await write(), []);
  keep(HERE, HERE);
  assert.deepEqual(await write(), ['offline-bound-v2', 'chat-lines:ch_0']);
  assert.equal((idb.rows.get('offline-bound-v2') as { pairing?: string }).pairing, HERE);
  assert.equal(idb.rows.get('offline'), older, 'the older snapshot is never written again');
});

test('a stale tab cannot erase a later pairing on chat removal or 4403, including a delete already waiting for storage', async (t) => {
  await olgasPhone(t);
  keep(HERE, HERE);
  const key = CHAT_PREFIX + 'ch_0';
  await idbCopyStore.writeChat('ch_0', { v: COPY_VERSION, at: 1, chatRef: 'garden', list: [] });
  const reading = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  idb.late = (asked) => {
    if (asked !== key && asked !== 'delete:' + key) return;
    reading.resolve();
    return resume.promise;
  };
  const pending = idbCopyStore.removeChat('ch_0');
  await reading.promise;
  const next = 'c'.repeat(32);
  keep(HERE, next);
  idb.rows.set(APP_KEY, scoped({ pairing: next }));
  idb.rows.set(key, { v: COPY_VERSION, at: 2, chatRef: 'new', list: [], pairing: next });
  const saved = new Map(idb.rows);
  idb.late = undefined;
  resume.resolve();
  await pending;
  await idbCopyStore.removeChat('ch_0');
  await idbCopyStore.forget();
  let forgotten = false;
  const stop = keepDeviceCopy({ phone: { forget: async () => { forgotten = true; } } as never });
  try {
    rpc.refused.value = 4403;
    assert.equal(forgotten, false, 'no clearing the new phone store either');
    assert.deepEqual(new Map(idb.rows), saved);
  } finally { stop(); rpc.refused.value = null; }
});

test('cleanup after a delayed read of an unbound chat does not delete its newer bound copy', async (t) => {
  await olgasPhone(t);
  readLocal(false);
  put('navigator', { userAgent: BROWSER, language: 'en' });
  keep(HERE, HERE);
  const key = CHAT_PREFIX + 'ch_9';
  const replacement: ChatCopy = { v: COPY_VERSION, at: 2, chatRef: 'garden', list: [] };
  let cleanup: Promise<void> | undefined;
  const store: CopyStore = {
    ...idbCopyStore,
    readChats: async () => {
      const old = await idbCopyStore.readChats();
      assert.deepEqual(old.map(([k]) => k), [key]);
      await idbCopyStore.writeChat('ch_9', replacement);
      return old;
    },
    removeChat: (id, expected) => (cleanup = idbCopyStore.removeChat(id, expected)),
  };
  await restoreDeviceCopy(store);
  assert.ok(cleanup);
  await cleanup;
  assert.deepEqual(idb.rows.get(key), { ...replacement, pairing: HERE });
  await idbCopyStore.removeChat('ch_9', { chatRef: 'former' });
  assert.ok(idb.rows.has(key));
  await idbCopyStore.removeChat('ch_9', { chatRef: 'garden' });
  assert.equal(idb.rows.has(key), false);
});

test('an app that gives no mark (older than this page): everything as before', async (t) => {
  await olgasPhone(t);
  keep(OLD, OLD);
  opened();
  const older = await pairingOf('older');
  const row = snapshot({ pairing: OLD });
  assert.equal(await older.ownCopies(() => assert.fail('nothing goes')), true);
  assert.equal(older.holdsCopies(), true);
  assert.equal(older.ownRow(row), row);
  assert.equal(older.marked(row), row);
  assert.deepEqual(kept(), { first: OLD, now: OLD });
});

test('the mark: what the app wrote into its page, in a browser the token\'s fingerprint – and the token stays where it is', (t) => {
  t.after(closed);
  const read = (page: Parameters<typeof opened>[0]) => { opened(page); return pageMark(); };
  entries.clear();
  for (const agent of [PHONE, 'Mozilla/5.0 (iPhone) AutarkIOS/1']) {
    assert.equal(read({ agent, mark: HERE }), HERE);
    for (const mark of [null, '', HERE.slice(1), HERE.toUpperCase(), `${HERE}\n`]) assert.equal(read({ agent, mark }), undefined);
  }
  assert.equal(read({ agent: BROWSER, mark: HERE }), undefined, 'a browser that is not paired');
  entries.set('wf.token', 'one');
  assert.equal(read({ agent: BROWSER }), tokenMark('one'));
  assert.equal(read({ agent: BROWSER, hash: '#token=two' }), tokenMark('two'), 'a new link counts at once');
  assert.notEqual(tokenMark('one'), tokenMark('two'));
  assert.equal(entries.get('wf.token'), 'one');
  assert.equal(location.hash, '#token=two', 'rpc.ts takes it');
});

test('a new pairing starts without the app tabs of the one before', async (t) => {
  await olgasPhone(t);
  entries.set('wf.workspaceAppTabs', JSON.stringify({ global: [{ id: 'screen', kind: 'screen' }] }));
  const tabs = async (label: string) => ((await import(new URL(`../../../src/ui/workspace/pages.ts?${label}`, import.meta.url).href)) as typeof import('../../../src/ui/workspace/pages.ts')).tabsOf('global').map((tab) => tab.id);
  keep(HERE, HERE);
  assert.deepEqual(await tabs('same'), ['screen']);
  keep(OLD, OLD);
  assert.deepEqual(await tabs('new'), []);
});

test('the names it drops are the ones their owners write, and the page asks before it reads', () => {
  const source = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  for (const [path, ...names] of [
    ['pwa/units.ts', '\'unit:\'', '\'units.pos\''], ['pwa/first-screen.ts', '\'first:'], ['pwa/kept-pictures.ts', '\'picture:\''], ['settings/device-wake.ts', '\'devices\''],
    ['shell/navigation.ts', '\'wf.lastChat\''], ['pwa/person-access.ts', '\'wf.person\''], ['workspace/PageView.tsx', '\'wf.pageState.\''],
    ['workspace/pages.ts', '\'wf.workspaceTab\'', '\'wf.workspaceAppTabs\''], ['index.html', '<head>'],
    ['../../../android/app/src/main/java/com/teydralab/autark/android/relay/UiFiles.java', '"autark-pairing"'], ['../../../ios/Autark/Core/UiFiles.swift', 'autark-pairing'],
  ]) for (const name of names) assert.ok(source(path).includes(name), `${path}: ${name}`);
  const main = source('main.tsx');
  assert.ok(main.indexOf('await ownCopies()') > 0 && main.indexOf('await ownCopies()') < main.indexOf('void restoreDeviceCopy('));
  assert.ok(main.indexOf('await ownCopies()') < main.indexOf('if (own) void readTicks()') && main.split('void readTicks()').length === 3, 'the ticks too; only the desktop window, which has no pairing, reads them before');
});
