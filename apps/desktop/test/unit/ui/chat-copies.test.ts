// This device's copy of each chat's newest lines (src/ui/pwa/chat-copies.ts, Einfach-Runde 29.11.2026): a stored value is a
// copy only of this version (its unusable lines left out); at start the RESTORE_MAX chats written to last come back into
// the store, never over a list that has lines; after a chat's lines changed its newest KEEP lines are written once, a
// second later; an emptied or forgotten chat loses its copy; a removed phone (4403) forgets them all and writes none.
// Owns: these assertions only. Never: a real IndexedDB (write, remove, forgetAll and read are fakes).

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { forgetChat, messages, messagesFor, putMessage } from '../../../src/ui/lib/store.ts';
import { CHAT_COPY_PREFIX, CHAT_COPY_VERSION, KEEP, RESTORE_MAX, keepChatCopies, readChatCopy, restoreChatCopies } from '../../../src/ui/pwa/chat-copies.ts';
import type { ChatCopy } from '../../../src/ui/pwa/chat-copies.ts';

const line = (conversationId: string, seq: number): Message => ({
  id: `${conversationId}_m${seq}`, conversationId, seq, authorId: 'ag_1', authorKind: 'agent', kind: 'text', body: `line ${seq}`, attachments: [],
  mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000 + seq,
});
const lines = (conversationId: string, count: number) => Array.from({ length: count }, (_, index) => line(conversationId, index + 1));
const ids = (conversationId: string) => messagesFor(conversationId).peek().map((message) => message.id);

test('readChatCopy: only a copy of this version with a time and a list; unusable lines are left out', () => {
  const good = line('c', 1);
  assert.equal(readChatCopy(undefined), null);
  assert.equal(readChatCopy(null), null);
  assert.equal(readChatCopy({ v: CHAT_COPY_VERSION + 1, at: 1, list: [good] }), null, 'another version is not used');
  assert.equal(readChatCopy({ v: 0, at: 1, list: [good] }), null);
  assert.equal(readChatCopy({ v: CHAT_COPY_VERSION, at: 'yesterday', list: [good] }), null);
  assert.equal(readChatCopy({ v: CHAT_COPY_VERSION, at: 1, list: 'nope' }), null);
  const copy = readChatCopy({ v: CHAT_COPY_VERSION, at: 5, list: [good, null, 7, { id: 'x' }, { ...good, seq: 'two' }, { ...good, id: 3 }, { ...good, createdAt: undefined }, line('c', 2)] })!;
  assert.deepEqual(copy.list.map((message) => message.id), ['c_m1', 'c_m2'], 'only lines with an id, chat, seq and time');
  assert.equal(copy.at, 5);
  assert.equal(copy.v, CHAT_COPY_VERSION);
});

test('restoreChatCopies: the newest RESTORE_MAX chats by time come back; a list that has lines is not overwritten; broken entries are skipped', async () => {
  const entries: Array<[string, unknown]> = [];
  for (let index = 0; index < RESTORE_MAX + 2; index++) {
    entries.push([`${CHAT_COPY_PREFIX}r${index}`, { v: CHAT_COPY_VERSION, at: 1000 + index, list: lines(`r${index}`, 2) } satisfies ChatCopy]);
  }
  entries.push([`${CHAT_COPY_PREFIX}broken`, { v: 99, at: 9_999, list: lines('broken', 1) }]);
  entries.push([`${CHAT_COPY_PREFIX}empty`, { v: CHAT_COPY_VERSION, at: 9_998, list: [] }]);
  entries.push(['other:key', { v: CHAT_COPY_VERSION, at: 9_997, list: lines('foreign', 1) }]);
  messagesFor('r41').value = [line('r41', 9)]; // the newest copy, but this chat already has a line (from the PC)
  const restored = await restoreChatCopies(async () => entries);
  assert.equal(restored, RESTORE_MAX, 'at most RESTORE_MAX');
  assert.equal(messages.has('r0'), false, 'the oldest copies stay on the device until their chat opens');
  assert.equal(messages.has('r1'), false);
  assert.deepEqual(ids('r2'), ['r2_m1', 'r2_m2'], 'the oldest of the kept ones');
  assert.deepEqual(ids('r40'), ['r40_m1', 'r40_m2']);
  assert.deepEqual(ids('r41'), ['r41_m9'], 'lines that are there stay');
  for (const id of ['broken', 'empty', 'foreign']) assert.equal(messages.has(id), false, `${id} is no copy`);
});

test('restoreChatCopies: storage that fails restores nothing and never throws', async () => {
  assert.equal(await restoreChatCopies(async () => { throw new Error('blocked'); }), 0);
});

test('keepChatCopies: the newest KEEP lines are written once, a second after the change; a forgotten chat loses its copy', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const written: Array<[string, ChatCopy]> = [];
  const removed: string[] = [];
  let forgot = 0;
  const stop = keepChatCopies({
    write: async (id, copy) => { written.push([id, copy]); },
    remove: async (id) => { removed.push(id); },
    forgetAll: async () => { forgot++; },
    now: () => 77,
  });
  t.after(() => { stop(); mock.timers.reset(); rpc.refused.value = null; });
  for (const message of lines('k_a', KEEP + 10)) putMessage(message, true);
  putMessage(line('k_b', 1), true);
  mock.timers.tick(999);
  assert.equal(written.length, 0, 'nothing is written while lines still come');
  mock.timers.tick(1);
  assert.deepEqual(written.map(([id]) => id).sort(), ['k_a', 'k_b'], 'one write per changed chat, however many lines came');
  const copy = written.find(([id]) => id === 'k_a')![1];
  assert.equal(copy.v, CHAT_COPY_VERSION);
  assert.equal(copy.at, 77);
  assert.equal(copy.list.length, KEEP);
  assert.equal(copy.list[0].seq, 11, 'the newest lines');
  assert.equal(copy.list.at(-1)!.seq, KEEP + 10);
  assert.deepEqual(removed, []);

  putMessage(line('k_b', 2));
  mock.timers.tick(1_000);
  assert.equal(written.length, 3, 'a later change is written again');
  assert.deepEqual(written[2][1].list.map((message) => message.seq), [1, 2]);

  forgetChat('k_b');
  mock.timers.tick(1_000);
  assert.deepEqual(removed, ['k_b'], 'the chat is gone: so is its copy');
  assert.equal(written.length, 3);
  assert.equal(forgot, 0);
});

test('keepChatCopies: a removed phone (4403) forgets every copy and writes none after it', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const written: string[] = [];
  let forgot = 0;
  const stop = keepChatCopies({ write: async (id) => { written.push(id); }, remove: async () => undefined, forgetAll: async () => { forgot++; }, now: () => 1 });
  t.after(() => { stop(); mock.timers.reset(); rpc.refused.value = null; });
  putMessage(line('k_c', 1), true);
  rpc.refused.value = 4403;
  assert.equal(forgot, 1, 'every copy is dropped at once');
  mock.timers.tick(2_000);
  assert.deepEqual(written, [], 'the change before the refusal is not written either');
  putMessage(line('k_c', 2));
  mock.timers.tick(2_000);
  assert.deepEqual(written, [], 'none while the phone is refused');
  rpc.refused.value = null;
  putMessage(line('k_c', 3));
  mock.timers.tick(1_000);
  assert.deepEqual(written, ['k_c'], 'a PC that answers again gets its copies written again');
});
