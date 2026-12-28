// 24.12.2026: which chat line names which file of a phone (pwa/file-lines.ts) – a picture is fetched when its line arrives, a
// voice message is not, and a file leaves the phone with the last line that names it.
// Owns: these assertions with a storage in memory, a fake link and lines put in by hand. Never: the store's limits
// (kept-files.test.ts), the units themselves (phone-local.test.ts), or a WebView.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_RELAY_SHARE, RELAY_DAY_BUDGET } from '../../../src/runtime/devices/rendezvous/phone-traffic.ts';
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

test('a line names its attachments and the files in an agent’s blocks; only a picture is worth having ahead', () => {
  const [b1, b2] = ['b1', 'b2'].map((id) => id.padEnd(64, '0')); // a block keeps a stored file's id only in its real form
  const block = (value: object) => `\`\`\`ui\n${JSON.stringify(value)}\n\`\`\``;
  const line = (body: string, attachments: Attachment[] = []) => ({ body, attachments, createdAt: 5 }) as unknown as Message;
  assert.deepEqual(filesOf(line('no fileId here')), []);
  assert.deepEqual(filesOf(line('', [picture('p1'), voice('v1'), picture('huge', PREVIEW_MAX + 1)])).map(({ id, picture: ahead }) => [id, ahead]), [['p1', true], ['v1', false], ['huge', false]]);
  assert.deepEqual(filesOf(line('', [picture('p1')]))[0]!.ref, { id: 'p1', name: 'p1.png', mime: 'image/png', size: SIZE, width: 40, height: 30, createdAt: 5 });
  assert.deepEqual(filesOf(line(block({ type: 'media', src: 'out/chart.png', fileId: b1 }))).map(({ id, picture: ahead }) => [id, ahead]), [[b1, true]]);
  assert.deepEqual(filesOf(line(block({ type: 'media', src: 'out/cut.mp4', fileId: b2 }))).map(({ id, picture: ahead }) => [id, ahead]), [[b2, false]]);
});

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

test('drawn and fetched at the same moment, a picture is loaded once', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [picture('p1')]));
  await Promise.all([readStored('p1', PREVIEW_MAX), readStored('p1', PREVIEW_MAX)]);
  await settle();
  assert.deepEqual(on.pc.asked, ['p1']);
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

test('the last picture that fits today and its preview share the same download, even with different limits', async (t) => {
  const on = phone(t);
  idb.rows.set('file-ahead', { since: NOW, files: 4, bytes: AHEAD_BYTES - SIZE });
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  on.pc.instead.set('p1', () => gate);
  on.lines(row('m1', 'c1', [picture('p1')]));
  assert.equal(await asked(on, 1), 1, 'fetching for offline use');
  const preview = readStored('p1', PREVIEW_MAX);
  await settle();
  release();
  assert.equal((await preview).size, SIZE);
  await settle();
  assert.deepEqual(on.pc.asked, ['p1']);
  assert.ok(holdsFile('p1'));
  assert.deepEqual(idb.rows.get('file-ahead'), { since: NOW, files: 5, bytes: AHEAD_BYTES });
});

test('one file, different limits: the first piece tells each reader whether it fits', async (t) => {
  const on = phone(t);
  const offsets: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  on.pc.instead.set('p1', async (offset) => {
    offsets.push(offset);
    if (offset) await gate;
    return { data: Buffer.alloc(SIZE / 2, offset ? 2 : 1).toString('base64'), size: SIZE, mime: 'image/png' };
  });
  const progress: number[] = [];
  let refused = 0;
  const tooBig = (max: number) => assert.rejects(readStored('p1', max), { name: 'FileTooLarge' }).then(() => { refused++; });
  const small = tooBig(SIZE - 1);
  const large = readStored('p1', PREVIEW_MAX, (ratio) => progress.push(ratio));
  await settle();
  assert.deepEqual(progress, [0.5]);
  // Another reader arrives with the second piece under way. No new first piece, no waiting for the second.
  const late = tooBig(SIZE - 2);
  const joined = readStored('p1', SIZE);
  await settle();
  const early = refused;
  release();
  const [result] = await Promise.all([large, small, late]);
  assert.equal(early, 2, 'both refusals before the second piece');
  assert.equal((await joined).size, SIZE);
  assert.deepEqual(progress, [0.5, 1]);
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.concat([Buffer.alloc(SIZE / 2, 1), Buffer.alloc(SIZE / 2, 2)]));
  assert.deepEqual(offsets, [0, SIZE / 2]);
  await settle();
});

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

test('storage slow to say how much was fetched today: nothing is fetched before it does, and the count goes on', async (t) => {
  const on = phone(t);
  t.after(() => { idb.late = undefined; });
  const today = { since: NOW, files: AHEAD_FILES - 1, bytes: 5 };
  idb.rows.set('file-ahead', today);
  idb.late = (key) => (key === 'file-ahead' ? Promise.reject(new Error('this read fails')) : undefined);
  on.lines(row('m1', 'c1', [picture('p1')], { created_at: NOW - 2 }));
  await settle();
  assert.deepEqual([on.pc.asked, idb.rows.get('file-ahead')], [[], today], 'a count that cannot be read is not begun anew');
  let answer = () => undefined as void;
  const held = new Promise<void>((go) => { answer = go; });
  idb.late = (key) => (key === 'file-ahead' ? held : undefined);
  on.lines(row('m2', 'c1', [picture('p2')], { created_at: NOW - 1 }), row('m3', 'c1', [picture('p3')]));
  await settle();
  await wait(2_200); // longer than a view would wait for the storage
  await settle();
  assert.deepEqual([on.pc.asked, idb.rows.get('file-ahead')], [[], today]);
  answer();
  await settle();
  assert.deepEqual(on.pc.asked, ['p3'], 'the one the day still has room for');
  assert.deepEqual(idb.rows.get('file-ahead'), { since: NOW, files: AHEAD_FILES, bytes: 5 + SIZE });
});

test('a full phone that cannot note how much was fetched today fetches nothing ahead, at no start; with room again it goes on', async (t) => {
  const on = phone(t);
  t.after(() => { idb.fault = undefined; });
  idb.fault = { name: 'QuotaExceededError', when: (key) => key.startsWith('file') };
  const line = row('m1', 'c1', [picture('p1')]);
  on.lines(line);
  await settle();
  for (let i = 0; i < 2; i++) { on.restart(); on.put(line); on.connect(); await settle(); }
  assert.deepEqual(on.pc.asked, [], 'else the same picture came again at every start');
  idb.fault = undefined;
  on.connect();
  await settle();
  assert.deepEqual([on.pc.asked, holdsFile('p1')], [['p1'], true]);
  assert.deepEqual(idb.rows.get('file-ahead'), { since: NOW, files: 1, bytes: SIZE }, 'what was never asked for is not counted');
});

test('a write of that count that never settles holds nothing up for good: ten seconds later the next ask fetches its picture', async (t) => {
  const on = phone(t);
  t.after(() => { idb.late = undefined; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turns = async () => { for (let n = 0; n < 60; n++) await new Promise((done) => { setImmediate(done); }); };
  /** So much time passes on this test's clock, and what it set off is done. */
  const pass = async (ms: number) => { await turns(); t.mock.timers.tick(ms); await turns(); };
  let stuck = 0;
  idb.late = (key) => (key === 'put:file-ahead' && !stuck++ ? new Promise(() => undefined) : undefined);
  on.lines(row('m1', 'c1', [picture('p1')]));
  await pass(5);
  assert.deepEqual([stuck, on.pc.asked], [1, []], 'the first write has begun, and nothing is asked for before it is there');
  await pass(9_000);
  on.connect();
  await pass(5);
  assert.deepEqual([stuck, on.pc.asked], [1, []], 'a slow storage gets its time');
  await pass(1_000);
  on.connect();
  await pass(5);
  assert.deepEqual([on.pc.asked, holdsFile('p1')], [['p1'], true]);
  assert.deepEqual(idb.rows.get('file-ahead'), { since: NOW, files: 1, bytes: SIZE }, 'the write that never came is not counted');
});

test('a picture in an agent’s block takes no more of the day than it is big, also when its load breaks', async (t) => {
  const on = phone(t);
  const [b1, b2, big, no, cut] = ['b1', 'b2', 'b3', 'b4', 'b5'].map((id) => id.padEnd(64, '0')) as [string, string, string, string, string];
  const block = (id: string) => row(`m-${id}`, 'c1', [], { body: `\`\`\`ui\n${JSON.stringify({ type: 'media', src: 'out/chart.png', fileId: id })}\n\`\`\`` });
  const half = async (offset: number) => ({ data: offset ? '' : Buffer.alloc(SIZE / 2).toString('base64'), size: SIZE, mime: 'image/png' });
  for (const id of [b1, b2]) on.pc.instead.set(id, half);
  on.lines(block(b1));
  await settle();
  assert.deepEqual([on.pc.asked, idb.rows.get('file-ahead')], [[b1, b1], { since: NOW, files: 1, bytes: SIZE }], 'its size, not the most a picture may have');
  on.pc.size.set(b2, () => { throw new Error('no answer'); });
  on.lines(block(b2));
  await settle();
  assert.deepEqual([on.pc.asked.slice(2), idb.rows.get('file-ahead')], [[b2, b2], { since: NOW, files: 2, bytes: SIZE + PREVIEW_MAX }], 'the PC does not say: the most');
  on.pc.asked.length = 0;
  on.pc.size.set(big, () => PREVIEW_MAX + 1);
  on.pc.gone.add(no);
  on.pc.size.set(cut, () => { on.cut(); throw new Error('the connection went'); });
  on.lines(block(big));
  await settle();
  on.lines(block(no));
  await settle();
  on.lines(block(cut));
  await settle();
  assert.deepEqual([on.pc.asked, (idb.rows.get('file-ahead') as { files: number }).files], [[], 2], 'too big, not for this person, no connection: no bytes are asked for');
  on.pc.size.clear();
  on.pc.instead.clear();
  on.connect();
  await settle();
  assert.deepEqual([b1, b2, big, no, cut].map(holdsFile), [true, true, false, false, true], 'the next connection brings what broke');
});

test('the pictures of one share, a third bigger on their way, take at most half of what marks a phone at the meeting server', () => {
  assert.ok(AHEAD_BYTES * 4 / 3 <= RELAY_DAY_BUDGET * PHONE_RELAY_SHARE / 2, `${AHEAD_BYTES} bytes`);
});

test('at most so many bytes a day, over all connections; a removed device forgets the count', async (t) => {
  const on = phone(t);
  const big = PREVIEW_MAX - 1;
  const data = Buffer.alloc(big).toString('base64');
  const fits = Math.floor(AHEAD_BYTES / big);
  const rows = Array.from({ length: fits + 6 }, (_, i) => row(`m${i}`, 'c1', [picture(`p${i}`, big)], { created_at: NOW - i }));
  for (let i = 0; i < rows.length; i++) on.pc.instead.set(`p${i}`, async () => ({ data, size: big, mime: 'image/png' }));
  on.lines(...rows);
  assert.equal(await asked(on, fits), fits);
  on.cut();
  on.connect();
  assert.equal(await asked(on, fits), fits);
  assert.deepEqual(idb.rows.get('file-ahead'), { since: NOW, files: fits, bytes: fits * big });
  const left = AHEAD_BYTES - fits * big;
  on.pc.instead.set('tiny', async () => ({ data: Buffer.alloc(left).toString('base64'), size: left, mime: 'image/png' }));
  on.lines(row('last', 'c1', [picture('tiny', left)]));
  assert.equal(await asked(on, fits + 1), fits + 1);
  assert.equal(on.pc.asked.at(-1), 'tiny', 'a smaller picture fits the last few bytes');
  assert.deepEqual(idb.rows.get('file-ahead'), { since: NOW, files: fits + 1, bytes: AHEAD_BYTES });
  await forgetFiles();
  assert.deepEqual([...idb.rows.keys()], []);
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

test('a chat lost a page before its line moves keeps the played sound, even while the next page waits', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [voice('v1')], { chat_ref: 'one' }));
  const sound = await readStored('v1', PREVIEW_MAX);
  await settle();
  on.page([{ k: 'conversations', id: 'c1', s: null }]);
  await settle();
  assert.ok(holdsFile('v1'), 'a page is not the end of the pull');
  on.lines(row('m1', 'c2', [voice('v1')], { chat_ref: 'two' }));
  await settle();
  assert.deepEqual((idb.rows.get('file-facts:v1') as { lines: object }).lines, { m1: 'c2' });
  on.restart();
  on.cut();
  assert.deepEqual(await (await readStored('v1', PREVIEW_MAX)).arrayBuffer(), await sound.arrayBuffer());
  assert.deepEqual(on.pc.asked, ['v1'], 'not fetched a second time');
  on.lost('c2');
  await settle();
  assert.ok(!holdsFile('v1'), 'a complete pull without another move removes it');
});

test('a cold move waits for the file facts, even if another pull finishes before the read', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [voice('v1')]));
  await readStored('v1', PREVIEW_MAX);
  await settle();
  on.restart();
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  idb.late = (key) => key === 'file-facts:' ? gate : undefined;
  t.after(() => { idb.late = undefined; release(); });
  on.lines(row('m1', 'c2', [voice('v1')]));
  await settle();
  on.lost('c1');
  await settle();
  release();
  await settle();
  assert.deepEqual((idb.rows.get('file-facts:v1') as { lines: object }).lines, { m1: 'c2' });
  on.restart();
  on.lost('c1');
  await settle();
  assert.ok(holdsFile('v1'), 'a stored line still names it even with the whole list unread');
  on.lost('c2');
  await settle();
  assert.ok(!holdsFile('v1'));
});

test('a restart between pages still retires a lost chat at the next completed pull', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [voice('v1')], { chat_ref: 'one' }));
  await readStored('v1', PREVIEW_MAX);
  await settle();
  on.page([{ k: 'conversations', id: 'c1', s: null }]);
  on.page([{ k: 'conversations', id: 'c1', s: { chat_ref: 'two' } }]);
  await settle();
  assert.ok(holdsFile('v1'));
  on.restart();
  on.take([]); // the phone's position was saved already, so the last page repeats nothing
  await settle();
  assert.equal(holdsFile('v1'), false, 'a stale line and a reused chat number do not grant access');
  assert.deepEqual([...idb.rows.keys()].filter((key) => key.endsWith(':v1')), []);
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

test('while the page still reads its store, the first screen’s few lines name nothing and fetch nothing; a line deleted then still takes its file along', async (t) => {
  const on = phone(t);
  t.after(() => { storeRead.value = true; });
  const shown = (id: string) => keepFile(id, new Blob([new Uint8Array(SIZE)], { type: 'image/png' }));
  await shown('before'); // kept just before the app was stopped: no line stands beside it yet
  on.restart();
  storeRead.value = false;
  for (const id of ['p1', 'p2', 'before']) on.put(row(`m-${id}`, 'c1', [picture(id)]));
  on.connect();
  await settle();
  for (const id of ['p1', 'p2']) await shown(id);
  await settle();
  on.lines(row('new', 'c2', [picture('p3')]));
  on.gone('m-p1', 'm-p2', 'm-before');
  await settle();
  assert.deepEqual(on.pc.asked, [], 'what to fetch is chosen from the whole history');
  assert.deepEqual(['p1', 'p2', 'before'].map(holdsFile), [true, true, true], 'another line may name them');
  on.put(row('older', 'c3', [picture('p2')])); // behind the first screen, still there
  storeRead.value = true;
  await settle();
  assert.deepEqual(['p1', 'p2', 'before'].map(holdsFile), [false, true, false], 'the deleted lines were the last ones of two of them');
  assert.deepEqual((idb.rows.get('file-facts:p2') as { lines: object }).lines, { older: 'c3' });
  assert.deepEqual(on.pc.asked, ['p3'], 'the line that came meanwhile brings its picture now');
});

test('an attachment taken out of its line goes; an edited text leaves it', async (t) => {
  const on = phone(t);
  on.lines(row('m1', 'c1', [picture('p1'), picture('p2')]));
  await settle();
  on.lines(row('m1', 'c1', [picture('p1')], { body: 'edited' }));
  await settle();
  assert.deepEqual([holdsFile('p1'), holdsFile('p2')], [true, false]);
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

test('a video’s light copy goes with the line that names the video', async (t) => {
  const on = phone(t);
  const video: Attachment = { fileId: 'film', name: 'film.mp4', mime: 'video/mp4', size: 90_000_000 };
  on.lines(row('m1', 'c1', [video]));
  rememberCopy('light', 'film');
  await keepFile('light', new Blob([new Uint8Array(SIZE)], { type: 'video/mp4' }));
  await settle();
  assert.deepEqual((idb.rows.get('file-facts:light') as { lines: object }).lines, { m1: 'c1' });
  on.gone('m1');
  await settle();
  assert.equal(holdsFile('light'), false);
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

test('the start of a phone app follows its lines before the page takes one', async () => {
  const { restoreDeviceCopy } = await import('../../../src/ui/pwa/device-copy.ts');
  const order: string[] = [];
  const page = {
    units: { onChange: () => { order.push('follows'); return () => undefined; }, onPulled: () => () => undefined },
    start: async () => { order.push('reads'); return 2; },
  };
  const restored = await restoreDeviceCopy({ readApp: async () => null, readChats: async () => [] } as never, page as never);
  assert.deepEqual([order, restored], [['follows', 'reads'], { app: false, chats: 2 }]);
});
