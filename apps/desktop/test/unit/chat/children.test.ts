// B-078 sub-chats (src/runtime/chat/children.ts, ui/chat/list-order.ts nestChats): a chat goes under another one level deep
// (never under a sub-chat, never itself, never an app chat; a chat with sub-chats stays on top), back on top with null; an
// agent only between chats it is in; the list nests sub-chats under their parent and never shows a task's room as a row.
// Rebuild tasks P6: message threads are gone – no thread is made, no summary counts replies, a deleted chat puts its
// sub-chats on top.
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import * as children from '../../../src/runtime/chat/children.ts';
import { childrenOf, setParent } from '../../../src/runtime/chat/children.ts';
import { nestChats } from '../../../src/ui/chat/list-order.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { agent, harness } from './harness.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ada', 'Ada'));
  h.org.add(agent('ag_tom', 'Tom'));
  const s = h.services as RuntimeServices;
  const group = h.chats.create({ title: 'Launch', agentIds: ['ag_ada', 'ag_tom'], createdBy: HUMAN_ID });
  const design = h.chats.create({ title: 'Design', agentIds: ['ag_ada'], createdBy: HUMAN_ID });
  const copy = h.chats.create({ title: 'Copy', agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  return { ...h, s, group, design, copy };
}

const code = (error: unknown) => (error as { code?: string }).code;

test('a chat goes under another one level deep and back on top', () => {
  const h = setup();
  setParent(h.s, h.design.id, h.group.id, HUMAN_ID);
  assert.equal(h.chats.get(h.design.id)!.settings.parentId, h.group.id);
  assert.deepEqual(childrenOf(h.s, h.group.id), [h.design.id]);
  assert.throws(() => setParent(h.s, h.copy.id, h.design.id, HUMAN_ID), (error: Error) => code(error) === 'conflict' && /itself a sub-chat/.test(error.message), 'never under a sub-chat');
  assert.throws(() => setParent(h.s, h.group.id, h.copy.id, HUMAN_ID), /has sub-chats of its own/, 'a parent stays on top');
  assert.throws(() => setParent(h.s, h.copy.id, h.copy.id, HUMAN_ID), /not under itself/);
  assert.throws(() => setParent(h.s, h.copy.id, 'ch_nothing', HUMAN_ID), (error: Error) => code(error) === 'not_found');
  setParent(h.s, h.design.id, null, HUMAN_ID);
  assert.equal(h.chats.get(h.design.id)!.settings.parentId, undefined, 'back on top');
  assert.deepEqual(childrenOf(h.s, h.group.id), []);
});

test('an agent places only chats it is in, under chats it is in; app chats stay where they are', () => {
  const h = setup();
  assert.throws(() => setParent(h.s, h.copy.id, h.group.id, 'ag_ada'), (error: Error) => code(error) === 'forbidden', 'Ada is not in Copy');
  assert.throws(() => setParent(h.s, h.design.id, h.copy.id, 'ag_ada'), (error: Error) => code(error) === 'forbidden', 'Ada is not in the parent');
  setParent(h.s, h.design.id, h.group.id, 'ag_ada');
  assert.equal(h.chats.get(h.design.id)!.settings.parentId, h.group.id);
  const app = h.chats.create({ title: 'Customize', agentIds: [], createdBy: HUMAN_ID, settings: { system: 'customize' } });
  assert.throws(() => setParent(h.s, h.copy.id, app.id, HUMAN_ID), /belongs to the app/);
});

test('the list nests sub-chats under their parent, one level; a task\'s room is never a row; no chat drops out', () => {
  const row = (id: string, settings: Record<string, string> = {}, task?: true) => ({ id, settings, ...(task ? { task } : {}) });
  const nodes = nestChats([
    row('a'), row('b', { parentId: 'a' }), row('t', {}, true), row('c'),
    row('d', { parentId: 'b' }), row('e', { parentId: 'gone' }), row('f', { parentId: 'a' }),
  ]);
  assert.deepEqual(nodes.map((node) => [node.chat.id, node.children.map((child) => child.id)]), [
    ['a', ['b', 'f']], ['c', []], ['d', []], ['e', []],
  ]);
});

test('no message threads: nothing makes one, no summary counts replies, a deleted chat puts its sub-chats on top', () => {
  const h = setup();
  assert.deepEqual(Object.keys(children).sort(), ['childrenOf', 'parentRefusal', 'setParent'], 'no thread is found or opened here any more');
  setParent(h.s, h.design.id, h.group.id, HUMAN_ID);
  const line = h.chats.send({ conversationId: h.group.id, body: 'Venue?', authorId: HUMAN_ID, authorKind: 'human' });
  h.chats.send({ conversationId: h.design.id, body: 'Logo draft', authorId: 'ag_ada', replyTo: line.id });
  for (const chat of h.chats.list({ includeHidden: true })) assert.equal('replies' in chat, false, `${chat.title}: no reply count`);
  h.chats.removeMessage(line.id, HUMAN_ID);
  assert.equal(h.chats.get(h.design.id)!.settings.parentId, h.group.id, 'a deleted message moves no chat');
  h.chats.remove(h.group.id);
  assert.equal(h.chats.get(h.design.id)!.settings.parentId, undefined, 'its sub-chat is back on top');
});