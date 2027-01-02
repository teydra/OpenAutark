// A chat's lines in the store (src/ui/lib/store.ts, Einfach-Runde 29.11.2026): a new line of a chat with no list starts it
// (create) – without create an unknown chat's line is ignored; the newest page of a chat is asked once at a time (a second
// caller shares it) and merges the lines and removals that arrived while it was on its way (they win over the page); this
// device's copy fills only an empty list and never covers lines the PC gave; a removed chat loses its lines; the lines that
// went as old go in one step; hooks hear of every change.
// Owns: these assertions only. Never: a real socket, runtime or IndexedDB (rpc.call is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { linesBefore } from '../../../src/ui/lib/chat-lines.ts';
import { dropBefore, dropMessage, historyComplete, listIsLive, loadMessages, loadOlder, messages, messagesFor, onListChange, putMessage, restoreList } from '../../../src/ui/lib/store.ts';

const line = (conversationId: string, id: string, seq: number, extra: Partial<Message> = {}): Message => ({
  id, conversationId, seq, authorId: 'ag_1', authorKind: 'agent', kind: 'text', body: id, attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000 + seq, ...extra,
});
const ids = (conversationId: string) => messagesFor(conversationId).peek().map((message) => message.id);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Points rpc.call at `answer` for messages.list; returns the calls it got. */
function stubList(answer: (params: Record<string, unknown>) => Promise<Message[]>): Array<Record<string, unknown>> {
  const calls: Array<Record<string, unknown>> = [];
  (rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
    if (method !== 'messages.list') return {};
    calls.push(params);
    return answer(params);
  };
  return calls;
}

test('dropBefore takes every line from before that time in one step; a line on its way stays, and nothing old is no change', async () => {
  let release!: (page: Message[]) => void;
  stubList(() => new Promise<Message[]>((resolve) => { release = resolve; }));
  for (const seq of [1, 2, 3, 4]) putMessage(line('ch_old', `m${seq}`, seq), true);
  putMessage(line('ch_old', 'mine', 0, { state: 'sending' }), true, false);
  const loading = loadMessages('ch_old');
  const heard: string[] = [];
  const stop = onListChange((id) => heard.push(id));
  try {
    assert.deepEqual(linesBefore('ch_old', 1003), ['m1', 'm2'], 'named for whoever keeps a copy');
    assert.equal(heard.length, 0, 'and naming them changes nothing');
    dropBefore('ch_old', 1003);
    assert.deepEqual(ids('ch_old'), ['m3', 'm4', 'mine']);
    assert.deepEqual(heard, ['ch_old'], 'one change, however many went');
    dropBefore('ch_old', 1003);
    dropBefore('ch_never_held', 1003);
    assert.equal(heard.length, 1);
  } finally { stop(); }
  release([1, 2, 3, 4].map((seq) => line('ch_old', `m${seq}`, seq)));
  await loading;
  assert.deepEqual(ids('ch_old').filter((id) => id !== 'mine'), ['m3', 'm4'], 'a page asked for before does not bring them back');
});

test('loadMessages: a line that arrived while the page was on its way is kept, a line removed meanwhile stays removed', async () => {
  let release!: (page: Message[]) => void;
  stubList(() => new Promise<Message[]>((resolve) => { release = resolve; }));
  const loading = loadMessages('ch_merge');
  putMessage(line('ch_merge', 'new', 3), true); // an event: newer than the page
  dropMessage('ch_merge', 'gone'); // an event: the PC removed it
  putMessage(line('ch_merge', 'old', 1, { body: 'changed meanwhile' }), true);
  release([line('ch_merge', 'old', 1), line('ch_merge', 'gone', 2)]);
  await loading;
  assert.deepEqual(ids('ch_merge'), ['old', 'new'], 'seq order, the removed line not back');
  assert.equal(messagesFor('ch_merge').peek()[0].body, 'changed meanwhile', 'the line that came wins over the page');
  assert.equal(listIsLive('ch_merge'), true);
});

test('loadMessages: a full page does not take in an arrived edit of a line below it (it waits for loadOlder); a newer line and a line in the page are kept', async () => {
  let release!: (page: Message[]) => void;
  stubList(() => new Promise<Message[]>((resolve) => { release = resolve; }));
  const loading = loadMessages('ch_floor');
  putMessage(line('ch_floor', 'below', 5), true); // an edit of an old line the page does not hold
  putMessage(line('ch_floor', 'newer', 500), true);
  putMessage(line('ch_floor', 'p100', 100, { body: 'edited' }));
  release(Array.from({ length: 60 }, (_, index) => line('ch_floor', `p${index + 100}`, index + 100)));
  await loading;
  const held = ids('ch_floor');
  assert.equal(held.includes('below'), false);
  assert.equal(held.includes('newer'), true);
  assert.equal(held.length, 61);
  assert.equal(messagesFor('ch_floor').peek()[0].body, 'edited');
});

test('restoreList: fills an empty or missing list (sorted), never covers lines that are there', () => {
  restoreList('ch_copy', [line('ch_copy', 'm6', 6), line('ch_copy', 'm5', 5)]);
  assert.deepEqual(ids('ch_copy'), ['m5', 'm6']);
  assert.equal(listIsLive('ch_copy'), false, 'a copy is from no connection: the PC\'s page replaces it');
  const asked = stubList(() => new Promise<Message[]>(() => undefined)); // its page never comes in this test
  putMessage(line('ch_copy', 'm2', 2));
  assert.deepEqual(ids('ch_copy'), ['m5', 'm6'], 'its oldest line is the page floor: an unknown older line waits for its page');
  assert.deepEqual(asked.map((call) => call.conversationId), ['ch_copy'], 'a line put into a list from no connection asks the PC for the chat\'s page in the background');
  restoreList('ch_copy', [line('ch_copy', 'x1', 1)]);
  assert.deepEqual(ids('ch_copy'), ['m5', 'm6'], 'a list with lines is not overwritten');

  messagesFor('ch_live').value = [line('ch_live', 'live', 9)];
  restoreList('ch_live', [line('ch_live', 'stale', 1)]);
  assert.deepEqual(ids('ch_live'), ['live']);
  restoreList('ch_empty', []);
  assert.equal(messages.has('ch_empty'), false, 'an empty copy makes no list');
});

test('loadOlder: the newest page replaces the list while older lines are on their way: the lines between them are asked for, not skipped', async () => {
  // A long call: the chat's summary names the call's row, older than the 60 lines of the call that make the newest page.
  const pc = [line('ch_call', 'older note', 1), line('ch_call', 'call row', 2), ...Array.from({ length: 60 }, (_, index) => line('ch_call', `said ${index}`, index + 3))];
  const releases: Array<() => void> = [];
  const calls = stubList((params) => new Promise<Message[]>((resolve) => {
    const before = (params.beforeSeq as number | undefined) ?? Infinity;
    releases.push(() => resolve(pc.filter((message) => message.seq < before).slice(-60)));
  }));
  putMessage(pc[1], true, false);
  const newest = loadMessages('ch_call');
  const older = loadOlder('ch_call');
  await tick();
  releases[0]();
  await newest;
  releases[1]();
  await tick();
  releases[2]?.();
  assert.equal(await older, 2);
  assert.deepEqual(ids('ch_call'), pc.map((message) => message.id), 'the call row is there, and nothing is missing');
  assert.deepEqual(calls.map((params) => params.beforeSeq), [undefined, 2, 3]);
  assert.equal(historyComplete.has('ch_call'), true);
});
