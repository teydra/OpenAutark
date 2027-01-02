// 24.12.2026: which chat line names which file of a phone (pwa/file-lines.ts) – a picture is fetched when its line arrives, a
// voice message is not, and a file leaves the phone with the last line that names it.
// Owns: these assertions with a storage in memory, a fake link and lines put in by hand. Never: the store's limits
// (kept-files.test.ts), the units themselves (phone-local.test.ts), or a WebView.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryIdb } from './memory-idb.ts';

// inside the Android app (before the modules under test read it)
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 AutarkAndroid/0.3.38', platform: 'Linux armv8l' } });
const idb = memoryIdb();
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { messages, messagesFor } = await import('../../../src/ui/lib/chat-lines.ts');
const { storeRead } = await import('../../../src/ui/lib/local-store.ts');
const { fileFacts, readStored, PREVIEW_MAX } = await import('../../../src/ui/lib/files.ts');
const { filesReady, forgetFiles, holdsFile, keepFile, rememberCopy, restartFileStore } = await import('../../../src/ui/pwa/kept-files.ts');
const { AHEAD_BYTES, AHEAD_DAY_MS, AHEAD_FILES, filesOf, watchFileLines } = await import('../../../src/ui/pwa/file-lines.ts');
type Change = import('../../../src/ui/pwa/units.ts').UnitChange;
type Attachment = import('../../../src/shared/model/chat.ts').Attachment;
type Message = import('../../../src/shared/model/chat.ts').Message;

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const SIZE = 1000;
const picture = (fileId: string, size = SIZE): Attachment => ({ fileId, name: `${fileId}.png`, mime: 'image/png', size, width: 40, height: 30 });
const voice = (fileId: string): Attachment => ({ fileId, name: `${fileId}.webm`, mime: 'audio/webm', size: SIZE, durationMs: 9_000 });
/** A chat line as its unit carries it: the row of its PC, lists as JSON text. */
const row = (id: string, chat: string, attachments: Attachment[], more: Record<string, unknown> = {}) => ({
  id, conversation_id: chat, seq: 1, author_id: 'agt_1', author_kind: 'agent', kind: 'message', body: '', attachments: JSON.stringify(attachments), mentions: '[]', priority: 'normal', state: 'sent', silent: 0, meta: '{}', created_at: NOW, ...more,
});
const wait = (ms = 0) => new Promise<void>((done) => { setTimeout(done, ms); });
/** Until everything under way has settled: counted in turns, so a slow machine only takes longer. */
const settle = async () => { for (let i = 0; i < 4; i++) { await wait(5); for (let n = 0; n < 60; n++) await new Promise((done) => { setImmediate(done); }); } };

/** A phone app's page: its lines, a link that answers for every file, and the watcher. Lines reach the lists after the watcher heard them, as in local-page.ts. */
function phone(t: { after(fn: () => void): void }, { grant = 1e12 } = {}) {
  const real = { call: rpc.call, onOpen: rpc.onOpen };
  const opened = new Set<() => void>();
  let hear: (changes: readonly Change[]) => void = () => undefined;
  const clock = { now: NOW };
  const pc = {
    asked: [] as string[],
    /** What a read of this file does before it answers, or its own answer. */
    instead: new Map<string, (offset: number) => Promise<{ data: string; size: number; mime: string } | void>>(),
    gone: new Set<string>(),
    /** What files.get says of this file's size (SIZE without one), or how it fails. */
    size: new Map<string, () => number>(),
  };
  idb.rows.clear();
  restartFileStore({ idle: () => undefined, grant: async () => grant, now: () => clock.now });
  messages.clear();
  (rpc as unknown as { call: unknown }).call = async (method: string, { id, offset }: { id: string; offset: number }) => {
    if (method === 'files.get') { if (pc.gone.has(id)) throw Object.assign(new Error('gone'), { code: 'not_found' }); return { id, name: id, mime: 'image/png', size: pc.size.get(id)?.() ?? SIZE, createdAt: 1 }; }
    assert.equal(method, 'files.piece');
    pc.asked.push(id);
    const own = await pc.instead.get(id)?.(offset);
    if (own) return own;
    return { data: Buffer.alloc(SIZE, id).toString('base64'), size: SIZE, mime: id.startsWith('v') ? 'audio/webm' : 'image/png' };
  };
  (rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { opened.add(fn); return () => { opened.delete(fn); }; };
  rpc.status.value = 'open';
  let pulled = (): void => undefined;
  let atEnd = false;
  const stored = new Map<string, Record<string, unknown>>(); // units survive restart, even if a list was not read
  const start = () => watchFileLines({
    units: {
      get atEnd() { return atEnd; },
      onChange: (fn) => { hear = fn; return () => { hear = () => undefined; }; },
      onPulled: (fn) => { pulled = fn; return () => { pulled = () => undefined; }; },
      pick: async (kind, ids) => ids.flatMap((id) => {
        const s = stored.get(`${kind}/${id}`);
        return s ? [{ id, s, l: 1, at: NOW, by: 'pc' }] : [];
      }),
    },
    now: () => clock.now, wait: () => wait(1),
  });
  let stop = start();
  const page = (changes: Change[]) => {
    atEnd = false;
    hear(changes);
    for (const { k, id, s } of changes) {
      if (s) stored.set(`${k}/${id}`, s); else stored.delete(`${k}/${id}`);
      if (k === 'conversations' && !s) { messages.delete(id); continue; }
      if (k !== 'messages') continue;
      for (const list of messages.values()) if (list.peek().some((line) => line.id === id)) list.value = list.peek().filter((line) => line.id !== id);
      if (s) put(s);
    }
  };
  const take = (changes: Change[]) => { page(changes); atEnd = true; pulled(); };
  const put = (s: Record<string, unknown>) => {
    const chat = String(s.conversation_id);
    stored.set(`messages/${s.id}`, s);
    if (!stored.has(`conversations/${chat}`)) stored.set(`conversations/${chat}`, { id: chat, chat_ref: s.chat_ref, created_at: 1 });
    const list = messagesFor(chat);
    list.value = [...list.peek(), { id: s.id, conversationId: chat, unitChatRef: s.chat_ref ?? null, body: s.body, attachments: JSON.parse(String(s.attachments)), createdAt: s.created_at } as unknown as Message];
  };
  t.after(() => { stop(); Object.assign(rpc, real); rpc.status.value = 'connecting'; });
  return {
    pc, put, clock, page, take,
    lines: (...rows: ReturnType<typeof row>[]) => take(rows.map((s) => ({ k: 'messages', id: s.id, s }))),
    gone: (...ids: string[]) => take(ids.map((id) => ({ k: 'messages', id, s: null }))),
    lost: (chat: string) => take([{ k: 'conversations', id: chat, s: null }]),
    connect: () => { rpc.status.value = 'open'; for (const fn of [...opened]) fn(); },
    cut: () => { rpc.status.value = 'connecting'; },
    /** The app starts again on the same storage, with nothing in its memory. */
    restart: () => { stop(); restartFileStore({ idle: () => undefined, grant: async () => grant, now: () => clock.now }); messages.clear(); stop = start(); },
  };
}

test('a picture is fetched when its line arrives; a voice message, an old line’s picture and a second look are not', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [picture('p1'), voice('v1')]), row('m2', 'c1', [picture('p2')], { created_at: NOW - 8 * DAY }));
  await settle();
  assert.deepEqual(on.pc.asked, ['p1']);
  assert.deepEqual([holdsFile('p1'), holdsFile('v1'), holdsFile('p2')], [true, false, false]);
  on.lines(row('m1', 'c1', [picture('p1'), voice('v1')], { state: 'read' }));
  await settle();
  assert.deepEqual(on.pc.asked, ['p1'], 'it is here');
  assert.deepEqual((idb.rows.get('file-facts:p1') as { lines: object }).lines, { m1: 'c1' });
  assert.equal((idb.rows.get('file-ref:p1') as { name: string }).name, 'p1.png', 'it opens under its name without a connection');
});

test('a link that breaks halfway keeps nothing half: the picture comes with the next connection; a refused one is asked for once', async (t) => {
  const on = phone(t);
  on.pc.instead.set('p1', async (offset) => ({ data: offset ? '' : Buffer.alloc(SIZE / 2).toString('base64'), size: SIZE, mime: 'image/png' }));
  on.pc.instead.set('p2', async () => { throw Object.assign(new Error('not for this person'), { code: 'forbidden' }); });
  on.lines(row('m1', 'c1', [picture('p1')], { created_at: NOW - 1 }), row('m2', 'c1', [picture('p2')], { created_at: NOW - 2 }));
  await settle();
  assert.deepEqual(on.pc.asked, ['p1', 'p1', 'p2'], 'the newest line first, in two pieces');
  assert.deepEqual([...idb.rows.keys()], ['file-ahead'], 'only how much was asked for today');
  on.cut();
  on.pc.instead.clear();
  on.pc.asked.length = 0;
  on.lines(row('m3', 'c1', [picture('p3')]));
  await settle();
  assert.deepEqual(on.pc.asked, [], 'no connection, no ask');
  on.connect();
  await settle();
  assert.deepEqual(on.pc.asked, ['p3', 'p1'], 'what came meanwhile and what broke; the refused one is not asked for again');
  assert.deepEqual([holdsFile('p1'), holdsFile('p2'), holdsFile('p3')], [true, false, true]);
});

test('a new connection fetches what came without one, the newest lines first and never more than there is room for', async (t) => {
  const on = phone(t, { grant: 100_000 }); // 10,000 bytes for pictures
  on.cut();
  for (let i = 0; i < 20; i++) on.put(row(`m${i}`, 'c1', [picture(`p${i}`)], { created_at: NOW - i }));
  on.connect();
  await settle();
  assert.equal(on.pc.asked.length, 10);
  on.connect();
  await settle();
  assert.equal(on.pc.asked.length, 10, 'what does not fit is not fetched at every connection');
});

/** Three times as many new pictures as a day may fetch ahead, the newest first. */
const manyPictures = () => Array.from({ length: 3 * AHEAD_FILES }, (_, i) => row(`m${i}`, 'c1', [picture(`p${i}`)], { created_at: NOW - i }));
/** How many files were asked for, once `count` were and the next one had its time to be asked for too. */
const asked = async (on: ReturnType<typeof phone>, count: number) => {
  for (let i = 0; i < 1000 && on.pc.asked.length < count; i++) await wait(5);
  for (let i = 0; i < 3; i++) await settle();
  return on.pc.asked.length;
};

test('at most so many a day: a new connection and a new start of the app do not begin anew, the next day does', async (t) => {
  const on = phone(t);
  on.lines(...manyPictures());
  assert.equal(await asked(on, AHEAD_FILES), AHEAD_FILES);
  for (let i = 0; i < 2; i++) { on.cut(); on.connect(); assert.equal(await asked(on, AHEAD_FILES), AHEAD_FILES, 'the phone changed its network'); }
  on.clock.now += AHEAD_DAY_MS - 1;
  on.restart();
  for (const line of manyPictures()) on.put(line);
  on.connect();
  assert.equal(await asked(on, AHEAD_FILES), AHEAD_FILES, 'the app was stopped and started');
  on.clock.now += 1;
  on.cut();
  on.connect();
  assert.equal(await asked(on, 2 * AHEAD_FILES), 2 * AHEAD_FILES, 'a day later the next ones come');
  assert.equal(new Set(on.pc.asked).size, 2 * AHEAD_FILES, 'none of them twice');
});

test('a deleted message takes its picture and its voice message along, but not a file another line names', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [picture('p1'), voice('v1'), picture('both')]), row('m2', 'c2', [picture('both')]));
  await readStored('v1', PREVIEW_MAX); // played
  await settle();
  assert.deepEqual([holdsFile('p1'), holdsFile('v1'), holdsFile('both')], [true, true, true]);
  on.gone('m1');
  await settle();
  assert.deepEqual([holdsFile('p1'), holdsFile('v1'), holdsFile('both')], [false, false, true]);
  assert.deepEqual([...idb.rows.keys()].filter((key) => /:(p1|v1)$/.test(key)), []);
  on.lost('c2');
  await settle();
  assert.equal(holdsFile('both'), false, 'a chat this person lost');
});

test('a line moves as the old chat goes: its held sound stays with the new chat across restart', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [voice('v1')]));
  await readStored('v1', PREVIEW_MAX);
  await settle();
  assert.equal(holdsFile('v1'), true);
  on.take([{ k: 'conversations', id: 'c1', s: null }, { k: 'messages', id: 'm1', s: row('m1', 'c2', [voice('v1')]) }]);
  await settle();
  on.restart();
  on.lost('c1');
  await settle();
  assert.equal(holdsFile('v1'), true);
  on.lost('c2');
  await settle();
  assert.equal(holdsFile('v1'), false);
});

test('a message deleted while the app was closed takes its files along at the next start', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [picture('p1')]));
  await settle();
  on.restart(); // the page has not read a single line yet
  on.gone('m1');
  await settle();
  assert.deepEqual([await filesReady(), holdsFile('p1')], [true, false]);
});

test('a line that goes while its picture is still on its way: it does not stay', async (t) => {
  const on = phone(t);
  let answer: () => void = () => undefined;
  on.pc.instead.set('p1', () => new Promise<void>((done) => { answer = done; }));
  on.lines(row('m1', 'c1', [picture('p1')]));
  await settle();
  assert.deepEqual(on.pc.asked, ['p1']);
  on.gone('m1');
  answer();
  await settle();
  assert.equal(holdsFile('p1'), false);
  assert.deepEqual([...idb.rows.keys()].filter((key) => key.startsWith('file') && key !== 'file-ahead'), []);
});

test('what the PC no longer gives this person leaves the phone; without a connection the phone still knows the file', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [picture('p1')]));
  await settle();
  on.cut();
  assert.equal((await fileFacts('p1')).name, 'p1.png', 'from the phone');
  on.connect();
  on.pc.gone.add('p1');
  await fileFacts('p1');
  await settle();
  assert.equal(holdsFile('p1'), false);
});
