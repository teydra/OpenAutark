// T123/T124 (19.12.2026): the unsent task line is the same on every side of the owner and is never lost – typed offline on
// both, with an answer that got lost, given on one side, over a restart, with a file the PC no longer has.
// Several LineSync (a window, a phone) over the real store of the PC (runtime/tasks/draft.ts) with a map as its database.
// Owns: these assertions only. Never: a page, a socket or a microphone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { PACE } from '../../../src/shared/flow/again.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { SaveTaskDraft, TaskDraft } from '../../../src/shared/model/task-draft.ts';
import { NO_CHOICE, type PhraseChoice } from '../../../src/shared/model/task-line.ts';
import { DRAFT_FILES_MAX, DRAFT_TEXT_MAX, mergeDraft } from '../../../src/shared/model/task-draft.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import type { KeptLine } from '../../../src/ui/tasks/line-sync.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {};
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { localFileBlob, stageFile, dropLocalFile } = await import('../../../src/ui/lib/local-files.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { LineDrafts } = await import('../../../src/ui/tasks/line-drafts.ts');
const { LineOutbox } = await import('../../../src/ui/tasks/line-outbox.ts');
const { LineSync, isKeptLine } = await import('../../../src/ui/tasks/line-sync.ts');

const rec = (id: string): Attachment => ({ fileId: id, name: `${id}.wav`, mime: 'audio/wav', size: 9, durationMs: 1200 });
const lost = () => new RpcError({ code: 'unavailable', message: 'gone' });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const typed = () => wait(700); // longer than the save's pace

/** The PC: one line, its revision, and who hears of a change. The rule is runtime/tasks/draft.ts's (tested there over a database). */
function pc() {
  let now: TaskDraft = { store: '', rev: 0, text: '', attachments: [] };
  const ears = new Set<(event: { store: string; rev: number; save: string }) => void>();
  const files = new Map(['a', 'b', 'c'].map((id) => [id, rec(id)]));
  const ids = (list: Array<{ fileId: string }>) => list.map((file) => file.fileId).join(' ');
  return {
    ears, files, saves: 0,
    get line() { return now; },
    wipe() { now = { store: '', rev: 0, text: '', attachments: [] }; },
    save(draft: SaveTaskDraft) {
      this.saves += 1;
      const attachments = draft.attachments.flatMap((file) => files.get(file.fileId) ?? []);
      const missing = draft.attachments.filter((file) => !files.has(file.fileId)).map((file) => file.fileId);
      const saved = () => ({ saved: true as const, store: now.store, rev: now.rev, ...(missing.length ? { missing } : {}) });
      if (now.text === draft.text && ids(now.attachments) === ids(attachments)) return saved();
      if (draft.store !== now.store || draft.rev !== now.rev) return { saved: false as const, ...now };
      now = { store: now.store || `store${Math.random()}`, rev: now.rev + 1, text: draft.text, attachments, save: draft.save };
      for (const ear of ears) ear({ store: now.store, rev: now.rev, save: draft.save });
      return saved();
    },
  };
}

const storage = (): KeyValue & { map: Map<string, unknown>; fails?: boolean } => {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key) => structuredClone(map.get(key)),
    async set(key, value) { if (this.fails) throw new Error('full'); map.set(key, structuredClone(value)); },
    remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
    async batch(changes) { // one transaction: all of it or nothing
      if (this.fails) throw new Error('full');
      for (const { key, value } of structuredClone(changes)) {
        if (value === undefined) map.delete(key);
        else map.set(key, value);
      }
    },
  };
};

const bytes = storage();
Object.assign(pageStorage!, bytes);
const connected = async () => {
  rpc.status.value = 'open';
  await loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [] }));
};

/** The next page has the saved bytes, not a live picker or upload result. */
async function cold(fileId: string) {
  const blob = await bytes.get(fileId);
  assert.ok(blob);
  await dropLocalFile(fileId);
  assert.equal(await localFileBlob(fileId), undefined);
  await bytes.set(fileId, blob);
}

let seq = 0;
/** One side: its field, its storage (a restart gets the same one), its link. */
function side(server: ReturnType<typeof pc>, kv = storage()) {
  const line = { text: signal(''), choice: signal<PhraseChoice>(NO_CHOICE), files: signal<Attachment[]>([]), giving: signal(false) };
  const gone: string[] = [], tooBig: string[] = [];
  const state = { open: true, loseAnswers: 0, expire: 0, calls: 0, block: undefined as Promise<void> | undefined };
  const link = () => { if (!state.open) throw lost(); if (state.expire > 0) { state.expire -= 1; throw lost(); } }; // expire: no answer in time, the link stays
  const sync = new LineSync({
    line, gone: (files) => gone.push(...files.map((file) => file.fileId)), tooBig: (what) => tooBig.push(what),
    queue: new LineOutbox('owner', kv),
    box: new LineDrafts('taskdraft:', kv),
    open: () => state.open, id: () => `save${++seq}`, zone: () => 'UTC',
    read: async () => { state.calls += 1; link(); await state.block; return structuredClone(server.line); },
    save: async (draft) => {
      state.calls += 1; link();
      const answer = structuredClone(server.save(draft));
      if (state.loseAnswers > 0) { state.loseAnswers -= 1; state.open = false; throw lost(); }
      await state.block;
      return answer;
    },
  });
  const hear = (event: { store: string; rev: number; save: string }) => { if (state.open) sync.news(event); };
  server.ears.add(hear);
  return {
    line, gone, tooBig, state, sync, kv,
    type: (text: string) => { line.text.value = text; },
    add: (id: string) => { line.files.value = [...line.files.peek(), rec(id)]; },
    files: () => line.files.peek().map((file) => file.fileId),
    online: (on: boolean) => { state.open = on; if (on) sync.news(); },
    /** The page is gone (crash, close): it hears and does nothing any more. */
    crash: () => { sync.stop(); state.open = false; server.ears.delete(hear); },
  };
}

test('what is typed and recorded on one side stands on the other, and a given line leaves both', async () => {
  const server = pc();
  const [window, phone] = [side(server), side(server)];
  await Promise.all([window.sync.begin(), phone.sync.begin()]);
  window.type('Buy milk'); window.add('a'); await typed();
  assert.equal(phone.line.text.peek(), 'Buy milk');
  assert.deepEqual(phone.files(), ['a']);

  phone.line.giving.value = true; // given there: the line is empty before it ends
  phone.type(''); phone.line.files.value = [];
  await wait(50);
  assert.equal(window.line.text.peek(), 'Buy milk', 'the other side hears once it was given');
  phone.line.giving.value = false; await wait(50);
  assert.equal(window.line.text.peek(), '', 'at once, not at the pace of typing');
  assert.deepEqual(window.files(), []);
  await wait(20);
  assert.equal(window.kv.map.size, 0, 'nothing is unsent: nothing is kept on this device');
});

test('both sides wrote offline: nobody\'s words or recordings are lost, and both show the same', async () => {
  const server = pc();
  const [window, phone] = [side(server), side(server)];
  await window.sync.begin(); await phone.sync.begin();
  window.type('Call Ben'); await typed();
  window.online(false); phone.online(false);
  window.type('Call Ben at 5'); window.add('a');
  phone.type('Call Ben\nBuy milk'); phone.add('b');
  await typed();
  assert.equal(server.line.text, 'Call Ben', 'neither reached the PC');
  window.online(true); await wait(50);
  phone.online(true); await wait(50);
  for (const here of [window, phone]) {
    for (const words of ['Call Ben at 5', 'Buy milk']) assert.ok(here.line.text.peek().includes(words), `${words} in ${JSON.stringify(here.line.text.peek())}`);
    assert.deepEqual(here.files().sort(), ['a', 'b']);
  }
  assert.equal(window.line.text.peek(), phone.line.text.peek());
  assert.equal(server.line.text, phone.line.text.peek());
});

test('a call that expires on a link that stays is tried again by itself: a save and a read', async () => {
  const [empty, full] = [pc(), pc()];
  full.save({ store: '', rev: 0, save: 'before', text: 'Pay rent', attachments: [] });
  const [saves, reads] = [side(empty), side(full)];
  await saves.sync.begin();
  saves.state.expire = 1; reads.state.expire = 1;
  saves.type('Buy milk');
  await reads.sync.begin(); await typed();
  assert.equal(empty.line.text, '');
  assert.equal(reads.line.text.peek(), '');
  await wait(PACE.send.first + 100); // nobody types, and no link comes back
  assert.equal(empty.line.text, 'Buy milk');
  assert.equal(reads.line.text.peek(), 'Pay rent');
});

test('a line the PC does not take stays here, is said once, and goes out when it fits again', async () => {
  const server = pc();
  const window = side(server);
  await window.sync.begin();
  window.type('x'.repeat(DRAFT_TEXT_MAX + 1)); await typed();
  window.type('x'.repeat(DRAFT_TEXT_MAX + 2)); await typed();
  assert.equal(server.saves, 0);
  assert.deepEqual(window.tooBig, ['words']);
  assert.equal((window.kv.map.get('taskdraft:line') as KeptLine).body.text.length, DRAFT_TEXT_MAX + 2, 'kept on this device');
  window.type('x'.repeat(DRAFT_TEXT_MAX)); await typed();
  assert.equal(server.line.text.length, DRAFT_TEXT_MAX);
  window.line.files.value = Array.from({ length: DRAFT_FILES_MAX + 1 }, (_, at) => rec(`f${at}`)); await typed();
  assert.equal(server.saves, 1);
  assert.deepEqual(window.tooBig, ['words', 'files']);
  window.line.files.value = []; await wait(20); // as the PC has it: no round runs
  window.type('x'.repeat(DRAFT_TEXT_MAX + 1)); await typed();
  assert.deepEqual(window.tooBig, ['words', 'files', 'words'], 'said again after it fitted');
});

test('an answer that got lost does not double the words', async () => {
  const server = pc();
  const window = side(server);
  await window.sync.begin();
  window.type('Book'); await typed();
  window.state.loseAnswers = 1;
  window.type('Book the train'); await typed();
  assert.equal(server.line.text, 'Book the train', 'the save arrived, its answer did not');
  window.type('Book the train and a hotel');
  window.online(true); await typed();
  assert.equal(window.line.text.peek(), 'Book the train and a hotel');
  assert.equal(server.line.text, 'Book the train and a hotel');
});

test('a lost answer and a restart: the page that opens again knows its own words', async () => {
  const server = pc();
  const first = side(server);
  await first.sync.begin();
  first.state.loseAnswers = 1;
  first.type('Pay rent'); await typed();
  first.type('Transfer rent'); await wait(20);
  first.crash();
  const again = side(server, first.kv);
  await again.sync.begin(); await wait(20);
  assert.equal(again.line.text.peek(), 'Transfer rent');
  assert.equal(server.line.text, 'Transfer rent');
});

test('a crash offline keeps text and recordings on the device; a new page has them before any PC answers', async () => {
  const server = pc();
  const first = side(server);
  first.state.open = false;
  await first.sync.begin();
  first.type('Ask Anna'); first.add('c'); await wait(20); // no save's pace waited for
  first.crash();
  const again = side(server, first.kv);
  again.state.open = false;
  again.type('typed before'); // the field was there first
  await again.sync.begin();
  assert.ok(again.line.text.peek().includes('Ask Anna') && again.line.text.peek().includes('typed before'));
  assert.deepEqual(again.files(), ['c']);
  again.online(true); await wait(50);
  assert.deepEqual(server.line.attachments.map((file) => file.fileId), ['c']);
});

test('a line being given holds still: neither the other side\'s change nor a running answer touches it', async () => {
  const server = pc();
  const [window, phone] = [side(server), side(server)];
  await window.sync.begin(); await phone.sync.begin();
  window.type('Buy milk'); await typed();
  let free = () => undefined as void;
  window.state.block = new Promise<void>((resolve) => { free = resolve; });
  phone.type('Buy milk\nand eggs'); await typed(); // the window's read is on its way
  window.line.giving.value = true;
  free(); await wait(20);
  assert.equal(window.line.text.peek(), 'Buy milk');
  window.type(''); window.line.giving.value = false; await wait(80);
  assert.equal(window.line.text.peek(), 'and eggs', 'only what was not given is still unsent');
  assert.equal(phone.line.text.peek(), 'and eggs');
});

test('the PC lost its data: the line is there again, and a recording it no longer has is named', async () => {
  const server = pc();
  const window = side(server);
  await window.sync.begin();
  window.type('Write it'); window.add('a'); window.add('b'); await typed();
  server.wipe(); server.files.delete('a');
  window.online(false); window.online(true); await wait(50);
  assert.equal(server.line.text, 'Write it');
  assert.deepEqual(server.line.attachments.map((file) => file.fileId), ['b']);
  assert.deepEqual(window.gone, ['a']);
  assert.deepEqual(window.files(), ['b']);
});

test('typing is saved at a pace, not per key, also while it goes on; nothing goes out where the session has no such store', async () => {
  const server = pc();
  const window = side(server);
  await window.sync.begin();
  for (let i = 1; i <= 15; i += 1) { window.type('x'.repeat(i)); await wait(100); }
  assert.ok(server.saves >= 2 && server.saves <= 4, `${server.saves} saves in 1.5 s of typing`);
  const person = side(server);
  person.state.open = false;
  person.type('mine only'); await typed();
  assert.equal(person.state.calls, 0);
  assert.equal(person.kv.map.size, 0, 'not begun: nothing is kept, either');
});

test('a time the person picked stays with its line when the other side writes above it', async () => {
  const server = pc();
  const [window, phone] = [side(server), side(server)];
  await window.sync.begin(); await phone.sync.begin();
  window.type('Shop 09:00'); await typed();
  window.line.choice.value = { picked: '09:00', dropped: new Set() };
  phone.type('Pay 09:00\nShop 09:00'); await typed();
  assert.equal(window.line.text.peek(), 'Pay 09:00\nShop 09:00');
  assert.notEqual(window.line.choice.peek().picked, '09:00', 'the key of "Shop" is the second 09:00 now');
});

test('before a restart: kept here is enough, else it has to be on the PC, else it says no', async () => {
  const server = pc();
  const window = side(server);
  await window.sync.begin();
  window.kv.fails = true;
  window.type('Keep me');
  await window.sync.settle();
  assert.equal(server.line.text, 'Keep me', 'this device could not store it: the PC has it');
  window.state.open = false;
  window.type('Keep me too');
  await assert.rejects(window.sync.settle(), /not saved/);
  window.kv.fails = false;
  await window.sync.settle();
  assert.equal((window.kv.map.get('taskdraft:line') as KeptLine).body.text, 'Keep me too');
});

test('an entry of another shape is not taken for a line', () => {
  const entry = { key: 'line', at: 1, body: { text: 'a', attachments: [] }, base: { store: '', rev: 0, body: { text: '', attachments: [] } }, sent: [] };
  assert.equal(isKeptLine(entry), true);
  for (const bad of [null, {}, { ...entry, body: {} }, { ...entry, base: undefined }, { ...entry, sent: [{}] }, { ...entry, key: 'x' }]) assert.equal(isKeptLine(bad), false);
  assert.equal(mergeDraft(entry.body, entry.body, entry.body).text, 'a');
});

test('offline Give survives a restart and a lost answer without sending a local id or making a second task', async (t) => {
  await connected();
  const server = pc(), first = side(server);
  first.online(false);
  await first.sync.begin();
  const file = stageFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }));
  first.type('Review');
  first.line.files.value = [file];
  await first.sync.give('Review', [file], { files: [] });
  assert.equal(first.line.text.peek(), '');
  assert.deepEqual(first.files(), []);
  first.crash();
  await cold(file.fileId);
  const again = side(server, first.kv);
  const calls: string[] = [];
  let uploads = 0;
  t.mock.method(rpc, 'call', async (method: string, params: any) => {
    if (method === 'files.upload') {
      if (++uploads === 1) { again.online(false); throw lost(); }
      return { id: 'a', name: 'notes.txt', mime: 'text/plain', size: 5 };
    }
    assert.equal(method, 'tasks.addLine');
    assert.equal(params.text, 'Review');
    assert.deepEqual(params.attachments, [{ fileId: 'a', name: 'notes.txt' }]);
    calls.push(params.clientId);
    if (calls.length === 1) { again.online(false); throw lost(); }
    return { tasks: [], failed: [] };
  });
  await again.sync.begin();
  assert.equal(uploads, 1);
  assert.equal(calls.length, 0);
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'hello');
  again.online(true); await wait(50);
  assert.equal(calls.length, 1);
  again.crash();
  await cold(file.fileId);
  const last = side(server, again.kv);
  await last.sync.begin();
  assert.equal(calls.length, 2);
  assert.ok(calls[0]);
  assert.equal(calls[0], calls[1]);
  assert.equal(await localFileBlob(file.fileId), undefined);
  assert.equal(last.kv.map.size, 0);
});

test('a late draft upload does not resurrect a removed picture or pass its local id to tasks.saveDraft', async (t) => {
  await connected();
  const server = pc(), here = side(server);
  here.online(false);
  await here.sync.begin();
  const file = stageFile(new File(['picture'], 'page.png', { type: 'image/png' }));
  here.type('Just text');
  here.line.files.value = [file];
  const gate = Promise.withResolvers<void>();
  let called = false;
  t.mock.method(rpc, 'call', async () => {
    called = true;
    await gate.promise;
    return { id: 'a', name: 'page.png', mime: 'image/png', size: 7 };
  });
  here.online(true); await wait(30);
  assert.equal(called, true);
  here.line.files.value = [];
  gate.resolve(); await wait(50);
  assert.equal(server.line.text, 'Just text');
  assert.deepEqual(server.line.attachments, []);
  assert.deepEqual(here.files(), []);
  assert.deepEqual(here.gone, []);
  assert.equal(await localFileBlob(file.fileId), undefined);
});

test('Give during a draft upload gets its own turn even when that upload is permanently refused', async (t) => {
  await connected();
  const here = side(pc());
  here.online(false);
  await here.sync.begin();
  const file = stageFile(new File(['no'], 'page.png', { type: 'image/png' }));
  here.type('Review');
  here.line.files.value = [file];
  const gate = Promise.withResolvers<void>();
  let attempts = 0;
  t.mock.method(rpc, 'call', async () => {
    attempts++;
    await gate.promise;
    throw new RpcError({ code: 'forbidden', message: 'Refused' });
  });
  here.online(true); await wait(40);
  assert.equal(attempts, 1);
  here.line.giving.value = true;
  await here.sync.give('Review', [file], { files: [] });
  here.line.giving.value = false;
  assert.equal(here.line.text.peek(), '');
  await wait(20);
  gate.resolve(); await wait(60);
  assert.equal(attempts, 2, 'one draft upload, one Give, no retry loop');
  assert.equal(here.line.text.peek(), 'Review');
  assert.deepEqual(here.files(), [file.fileId]);
  here.crash();
});

test('two offline tabs: each Give survives the other draft writer and an unrelated third draft', async (t) => {
  const server = pc(), a = side(server), b = side(server, a.kv);
  a.online(false); b.online(false);
  await Promise.all([a.sync.begin(), b.sync.begin()]);
  for (const [tab, name] of [[a, 'a'], [b, 'b']] as const) {
    tab.type(name); tab.add(name);
    await tab.sync.give(name, tab.line.files.peek(), { files: [] });
  }
  a.type('c'); a.add('c'); await a.sync.settle();
  a.crash(); b.crash();
  const calls: string[] = [];
  t.mock.method(rpc, 'call', async (_: string, params: any) => {
    calls.push(params.text);
    return { tasks: [], failed: [] };
  });
  const next = side(server, a.kv);
  await next.sync.begin();
  assert.deepEqual(calls.sort(), ['a', 'b']);
  assert.equal(next.line.text.peek(), 'c');
  assert.deepEqual(next.files(), ['c']);
  next.crash();
});


test('another tab removed the picked draft: Give checks the bytes again before acknowledging a durable queue entry', async (t) => {
  await connected();
  const server = pc(), a = side(server);
  a.online(false);
  await a.sync.begin();
  const file = stageFile(new File(['X'], 'x.txt', { type: 'text/plain' }));
  a.type('Send X');
  a.line.files.value = [file];
  await a.sync.settle();

  // A different JS realm clears both records, not the live picker held only by tab A.
  const sibling = new LineDrafts('taskdraft:', a.kv);
  assert.equal((await sibling.load())?.body.attachments[0]?.fileId, file.fileId);
  await sibling.write();
  await bytes.remove(file.fileId);
  await a.sync.give('Send X', [file], { files: [] });
  assert.equal(a.line.text.peek(), '');
  a.crash();
  await cold(file.fileId);

  const sent: string[] = [];
  t.mock.method(rpc, 'call', async (method: string, params: any) => {
    if (method === 'files.upload') return { id: 'a', name: 'x.txt', mime: 'text/plain', size: 1 };
    sent.push(params.text);
    assert.deepEqual(params.attachments, [{ fileId: 'a', name: 'x.txt' }]);
    return { tasks: [], failed: [] };
  });
  const next = side(server, a.kv);
  await next.sync.begin();
  assert.deepEqual(sent, ['Send X']);
  assert.equal(next.line.text.peek(), '');
  assert.equal(await localFileBlob(file.fileId), undefined);
  next.crash();
});

test('a sibling clearing the same pick while Give is committing cannot race the last-reference check', async () => {
  const server = pc(), a = side(server), b = side(server, a.kv);
  a.online(false); b.online(false);
  await a.sync.begin();
  const file = stageFile(new File(['X'], 'x.txt'));
  a.line.files.value = [file];
  await a.sync.settle();
  await b.sync.begin();
  assert.deepEqual(b.files(), [file.fileId]);
  const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const commit = a.kv.batch!.bind(a.kv);
  a.kv.batch = async (changes) => {
    entered.resolve();
    await finish.promise;
    await commit(changes);
  };
  const give = a.sync.give('', [file], { files: [] });
  await entered.promise;
  b.line.files.value = [];
  await wait(20);
  finish.resolve();
  await give;
  await wait(20);
  a.crash(); b.crash();
  assert.equal((await new LineOutbox('owner', a.kv).list()).length, 1);
  await cold(file.fileId);
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'X');
});

test('a Give in an already open offline tab does not replace or clear the other unsent picked draft', async () => {
  const server = pc(), a = side(server), b = side(server, a.kv);
  a.online(false); b.online(false);
  await Promise.all([a.sync.begin(), b.sync.begin()]);
  const file = stageFile(new File(['X'], 'x.txt'));
  a.type('Keep this');
  a.line.files.value = [file];
  await a.sync.settle();
  b.type('Unrelated');
  await b.sync.settle();
  assert.equal((await a.kv.values('taskdraft:')).length, 2);
  await b.sync.give('Unrelated', [], { files: [] });
  a.crash(); b.crash();
  await cold(file.fileId);
  const next = side(server, a.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.line.text.peek(), 'Keep this');
  assert.deepEqual(next.files(), [file.fileId]);
  assert.equal(await (await localFileBlob(file.fileId))?.text(), 'X');
  const queued = await new LineOutbox('owner', a.kv).list();
  assert.deepEqual(queued.map((p) => [p.text, p.attachments]), [['Unrelated', []]]);
  next.crash();
});

for (const from of ['draft', 'refusal', 'draft with a later pick']) {
  test(`a crash right after a Give of a ${from} was committed leaves one queued task and no editable copy of it`, async () => {
    const server = pc(), here = side(server);
    here.online(false);
    if (from === 'refusal') await here.sync.park('Review', NO_CHOICE, ['Review']);
    await here.sync.begin();
    assert.equal(here.sync.correcting, from === 'refusal');
    const file = stageFile(new File(['X'], 'x.txt'));
    here.type('Review');
    here.line.files.value = [file];
    await here.sync.settle();
    const later = from === 'draft with a later pick' ? ['b'] : [];
    for (const id of later) here.add(id);
    const commit = here.kv.batch!.bind(here.kv);
    here.kv.batch = async (changes) => { await commit(changes); here.crash(); };
    await here.sync.give('Review', [file], { files: [] });
    assert.equal(here.line.text.peek(), 'Review', 'the page went before it could clear its field');
    await cold(file.fileId);
    const again = side(server, here.kv);
    again.online(false);
    await again.sync.begin();
    assert.equal(again.line.text.peek(), '');
    assert.deepEqual(again.files(), later, 'only what was not given is still unsent');
    assert.equal(again.sync.correcting, false);
    const queued = await new LineOutbox('owner', here.kv).list();
    assert.deepEqual(queued.map((p) => [p.text, p.refused, p.attachments.map((f) => f.fileId)]), [['Review', undefined, [file.fileId]]]);
    assert.equal((await here.kv.values('taskdraft:')).length, later.length);
    assert.equal(await (await localFileBlob(file.fileId))?.text(), 'X');
    again.crash();
  });
}

test('a Give this device cannot store leaves the field and its draft as they were, and the next Give takes both', async () => {
  const here = side(pc());
  here.online(false);
  await here.sync.begin();
  here.type('Review'); here.add('a');
  await here.sync.settle();
  toasts.value = [];
  here.kv.fails = true;
  await here.sync.give('Review', here.line.files.peek(), { files: [] });
  assert.deepEqual(toasts.peek().map((toast) => toast.title), ['Task not queued. Keep this page open and try again']);
  assert.equal(here.line.text.peek(), 'Review');
  assert.deepEqual(here.files(), ['a']);
  const queue = new LineOutbox('owner', here.kv);
  assert.deepEqual(await queue.list(), []);
  assert.equal((here.kv.map.get('taskdraft:line') as KeptLine).body.text, 'Review');
  here.kv.fails = false;
  await here.sync.give('Review', here.line.files.peek(), { files: [] });
  assert.equal(here.line.text.peek(), '');
  assert.equal((await queue.list()).length, 1);
  assert.deepEqual(await here.kv.values('taskdraft:'), []);
  here.crash();
});

test('online, a device that can store nothing leaves the Give to the page once the PC has its files', async () => {
  const [here, status] = [side(pc()), rpc.status.peek()];
  rpc.status.value = 'closed'; // the file's upload has nowhere to go in here
  here.kv.fails = true; // full, or a browser without storage
  await here.sync.begin();
  const file = await stageFile(new File(['X'], 'plan.png', { type: 'image/png' }));
  here.type('Review'); here.line.files.value = [file];
  toasts.value = [];
  const give = () => here.sync.give('Review', here.line.files.peek(), { files: [] });
  const refused = () => toasts.peek().some((toast) => toast.title === 'Task not queued. Keep this page open and try again');
  assert.equal(await give(), true, 'its file is still on this device alone: nothing may go yet');
  assert.ok(refused());
  toasts.value = [];
  here.line.files.value = [{ ...file, fileId: 'a', localId: file.fileId } as Attachment];
  assert.equal(await give(), false, 'the page gives it directly');
  assert.ok(!refused());
  assert.equal(here.line.text.peek(), 'Review', 'the page clears the field once the task stands');
  assert.deepEqual(await new LineOutbox('owner', here.kv).list(), []);
  here.crash();
  rpc.status.value = status;
});

test('a Give whose file was taken out meanwhile says so and keeps the line', async () => {
  const here = side(pc());
  await here.sync.begin();
  here.type('Review'); here.add('a');
  const files = here.line.files.peek();
  here.line.files.value = [];
  toasts.value = [];
  assert.equal(await here.sync.give('Review', files, { files: [] }), true);
  assert.deepEqual(toasts.peek().map((toast) => toast.title), ['The files changed. Give the task again']);
  assert.equal(here.line.text.peek(), 'Review');
  assert.deepEqual(await new LineOutbox('owner', here.kv).list(), []);
  here.crash();
});

test('a Give from a tab with an older copy leaves the draft another tab wrote since', async () => {
  const server = pc(), a = side(server);
  a.online(false);
  await a.sync.begin();
  a.type('Old'); await a.sync.settle();
  const b = side(server, a.kv);
  b.online(false);
  await b.sync.begin();
  assert.equal(b.line.text.peek(), 'Old');
  a.type('Old and more'); a.add('a'); await a.sync.settle();
  await b.sync.give('Old', [], { files: [] });
  a.crash(); b.crash();
  const next = side(server, a.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.line.text.peek(), 'Old and more');
  assert.deepEqual(next.files(), ['a']);
  assert.deepEqual((await new LineOutbox('owner', a.kv).list()).map((p) => p.text), ['Old']);
  next.crash();
});

for (const action of ['edit', 'clear', 'give']) {
  test(`two tabs correcting one refusal: a stale ${action} cannot replace the other tab's new pick`, async () => {
    const server = pc(), a = side(server), b = side(server, a.kv);
    a.online(false); b.online(false);
    await a.sync.park('Old', NO_CHOICE, ['Old']);
    await Promise.all([a.sync.begin(), b.sync.begin()]);
    assert.ok(a.sync.correcting && b.sync.correcting);
    const file = stageFile(new File(['A'], 'a.txt'));
    a.line.files.value = [file];
    await a.sync.settle();
    if (action === 'give') {
      await b.sync.give('Old', [], { files: [] });
    } else {
      b.type(action === 'edit' ? 'Other' : '');
      await b.sync.settle();
      if (action === 'edit') {
        b.type('Other again');
        await b.sync.settle();
      }
    }
    a.crash(); b.crash();
    await cold(file.fileId);
    const entries = await new LineOutbox('owner', a.kv).list();
    assert.equal(entries.length, action === 'clear' ? 1 : 2);
    if (action === 'give') assert.deepEqual(entries.filter((p) => !p.refused).map((p) => p.text), ['Old']);
    if (action === 'edit') assert.ok(entries.some((p) => p.refused && p.text === 'Other again' && !p.attachments.length));
    const next = side(server, a.kv);
    next.online(false);
    await next.sync.begin();
    assert.ok(next.sync.correcting);
    assert.deepEqual(next.files(), [file.fileId]);
    assert.equal(await (await localFileBlob(file.fileId))?.text(), 'A');
    next.crash();
  });
}

test('a failed draft write after the bytes were stored warns once and retries offline without another keystroke', async () => {
  const here = side(pc());
  here.online(false);
  await here.sync.begin();
  toasts.value = [];
  here.kv.fails = true;
  const file = stageFile(new File(['Keep me'], 'note.txt'));
  here.line.files.value = [file];
  await assert.rejects(here.sync.settle(), /not saved/);
  assert.ok(await bytes.get(file.fileId));
  here.type('Latest');
  await assert.rejects(here.sync.settle(), /not saved/);
  assert.deepEqual(toasts.peek().map((toast) => toast.title), ['Could not save this task']);
  here.kv.fails = false;
  await wait(PACE.page.first + 150);
  here.crash();
  await cold(file.fileId);
  const next = side(pc(), here.kv);
  next.online(false);
  await next.sync.begin();
  assert.equal(next.line.text.peek(), 'Latest');
  assert.deepEqual(next.files(), [file.fileId]);
  next.crash();
});

for (const partial of [false, true]) {
  test(`a ${partial ? 'partially' : 'fully'} refused Give never borrows a new reminder’s files or time, even over a restart`, async (t) => {
    const server = pc(), a = side(server);
    a.online(false);
    await a.sync.begin();
    const text = partial ? 'Review\nCall 09:00' : 'Call 09:00';
    a.type(text); a.add('a');
    a.line.choice.value = { picked: '09:00', dropped: new Set() };
    await a.sync.give(text, a.line.files.peek(), { files: [] });
    a.type('Shop 10:00'); a.add('b');
    a.line.choice.value = { picked: '10:00', dropped: new Set() };
    const seen: Array<{ text: string; picked: string; attachments: Array<{ fileId: string }> }> = [];
    t.mock.method(rpc, 'call', async (_: string, params: any) => {
      seen.push(params);
      if (params.text === text) {
        if (partial) return { tasks: [], failed: ['Call 09:00'] };
        throw new RpcError({ code: 'forbidden', message: 'No' });
      }
      return { tasks: [], failed: [] };
    });
    a.online(true); await wait(60);
    assert.equal(a.line.text.peek(), 'Shop 10:00');
    assert.deepEqual(a.files(), ['b']);
    await a.sync.settle(); a.crash();
    const again = side(server, a.kv);
    await again.sync.begin();
    assert.equal(again.line.text.peek(), 'Shop 10:00');
    assert.equal(again.line.choice.peek().picked, '10:00');
    await again.sync.give('Shop 10:00', again.line.files.peek(), { files: [] });
    await wait(60);
    assert.deepEqual(seen.map((p) => [p.text, p.picked, p.attachments.map((file) => file.fileId)]), [
      [text, '09:00', ['a']], ['Shop 10:00', '10:00', ['b']],
    ]);
    assert.equal(again.line.text.peek(), 'Call 09:00');
    assert.deepEqual(again.files(), partial ? [] : ['a']);
    assert.equal(again.line.choice.peek().picked, '09:00');
    again.crash();
  });
}
