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
import { Outbox, type KeyValue } from '../../../src/ui/lib/outbox.ts';
import { RpcError } from '../../../src/ui/lib/rpc.ts';
import { LineSync, isKeptLine, type KeptLine } from '../../../src/ui/tasks/line-sync.ts';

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
  };
};

let seq = 0;
/** One side: its field, its storage (a restart gets the same one), its link. */
function side(server: ReturnType<typeof pc>, kv = storage()) {
  const line = { text: signal(''), choice: signal<PhraseChoice>(NO_CHOICE), files: signal<Attachment[]>([]), giving: signal(false) };
  const gone: string[] = [], tooBig: string[] = [];
  const state = { open: true, loseAnswers: 0, expire: 0, calls: 0, block: undefined as Promise<void> | undefined };
  const link = () => { if (!state.open) throw lost(); if (state.expire > 0) { state.expire -= 1; throw lost(); } }; // expire: no answer in time, the link stays
  const sync = new LineSync({
    line, gone: (files) => gone.push(...files.map((file) => file.fileId)), tooBig: (what) => tooBig.push(what),
    box: new Outbox<KeptLine>({ prefix: 'taskdraft:', key: (entry) => entry.key, at: (entry) => entry.at, valid: isKeptLine }, kv),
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
    crash: () => { state.open = false; server.ears.delete(hear); },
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
