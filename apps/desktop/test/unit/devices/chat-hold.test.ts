// What the windows hear of chats that changed by the sync (devices/sync/chat-hold.ts): one at once when nobody holds the
// list, all together when the last one lets go, every now and then while it is held for long, and that it is loading.
// Owns: these assertions. Never: when the sync holds the list (sync-chats-first.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { chatChanged, HELD_MS, holdChats, LOADING_MS } from '../../../src/runtime/devices/sync/chat-hold.ts';

function rig(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const h = harness();
  h.org.add(agent('ag_mara', 'Mara'));
  const [one, two] = ['One', 'Two'].map((title) => h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human', title }).id);
  const told: string[] = [];
  const name = (id: string) => (id === one ? 'one' : 'two');
  h.bus.on('chats.loaded', ({ chats }) => { told.push(`all: ${chats.map((chat) => name(chat.id)).join(' ')}`); });
  h.bus.on('conversation.upserted', (chat) => { told.push(name(chat.id)); });
  h.bus.on('chats.loading', ({ loading }) => { told.push(loading ? 'loading' : 'loaded'); });
  return { s: h.services, one, two, heard: () => told.splice(0), pass: (ms: number) => t.mock.timers.tick(ms) };
}

test('a chat that changed is told at once, and when the list is held with the others, once each', (t) => {
  const { s, one, two, heard } = rig(t);
  chatChanged(s, one);
  assert.deepEqual(heard(), ['one']);

  const [outer, inner] = [holdChats(s), holdChats(s)];
  for (const id of [one, two, one, two, one]) chatChanged(s, id);
  inner();
  inner(); // once counts
  assert.deepEqual(heard(), [], 'somebody still holds it');
  outer();
  assert.deepEqual(heard(), ['all: one two', 'one', 'two']);
  holdChats(s)();
  assert.deepEqual(heard(), [], 'nothing changed, nothing told');
});

test('a list held for long says so, and changes every now and then', (t) => {
  const { s, one, two, heard, pass } = rig(t);
  const quick = holdChats(s, true);
  pass(LOADING_MS - 1);
  quick();
  pass(LOADING_MS);
  assert.deepEqual(heard(), [], 'no sign for what is over at once');

  const long = holdChats(s, true);
  pass(LOADING_MS);
  assert.deepEqual(heard(), ['loading']);
  for (const id of [one, two]) chatChanged(s, id);
  pass(HELD_MS - LOADING_MS);
  assert.deepEqual(heard(), ['all: one two', 'one', 'two'], 'a catch-up that never ends keeps nothing back for good');
  chatChanged(s, two);
  long();
  assert.deepEqual(heard(), ['two', 'loaded']);
  pass(HELD_MS);
  assert.deepEqual(heard(), []);
});

test('a chat that is gone by then is left out', (t) => {
  const { s, one, two, heard } = rig(t);
  const free = holdChats(s);
  chatChanged(s, one);
  chatChanged(s, two);
  s.chats.remove(one);
  heard();
  free();
  assert.deepEqual(heard(), ['two']);
});
