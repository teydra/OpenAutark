// B-050 K2 in the UI (src/ui/lib/chat-naming.ts): a chat's name, partner and second line as the caller
// ('human') sees it – the default 1:1 by its partner, a topic chat as "Name · Topic", a group by its
// other members; and the UI's own label where the shared rule knows no name (a default 1:1 whose partner
// was removed, or a person whose access ended): "Untitled chat", never a blank. A task's own thread is named by its task
// (a quest's to-do too) – never "Untitled chat" – and its composer says "Write in this task…" (rebuild tasks P5: a line
// there goes to the task's owner).
// Owns: these assertions. Never: renders (the face: lib/chat-face.tsx, checked in test/ui/team-chats-window).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary, Member } from '../../../src/shared/model/chat.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import { UNKNOWN_TASK, UNTITLED_CHAT, chatPartner, chatSubtitle, chatTitle, composerPlaceholder } from '../../../src/ui/lib/chat-naming.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { allAgents } from '../../../src/ui/lib/store.ts';
import { dropTask, putTask, replaceTasks } from '../../../src/ui/lib/task-map.ts';
import { people } from '../../../src/ui/lib/people.ts';

allAgents.value = [
  { id: 'ag_lena', name: 'Lena', role: 'Research' } as Agent,
  { id: 'ag_ravi', name: 'Ravi', role: 'Writing' } as Agent,
];
people.value = [{ id: 'per_anna0000001', name: 'Anna', title: 'Design' } as Person];

function member(memberId: string, patch: Partial<Member> = {}): Member {
  return { conversationId: 'ch_1', memberId, kind: memberId.startsWith('ag_') ? 'agent' : 'human', role: 'member', readSeq: 0, joinedAt: 0, ...patch };
}

function chat(members: Member[], patch: Partial<ConversationSummary> = {}): ConversationSummary {
  return { id: 'ch_1', title: '', titleNamed: false, settings: {}, members, createdBy: 'human', pinned: false, lastSeq: 0, createdAt: 0, updatedAt: 0, unread: 0, working: [], openTasks: 0, ...patch } as ConversationSummary;
}

test('chatTitle: the default 1:1 by its partner, a topic chat as "Name · Topic", a group by its other members', () => {
  const direct = chat([member('human'), member('ag_lena')], { settings: { direct: true } });
  assert.equal(chatTitle(direct), 'Lena');
  assert.equal(chatPartner(direct)?.memberId, 'ag_lena');
  assert.equal(chatSubtitle(direct), 'Research');
  assert.equal(chatTitle(chat([member('human'), member('ag_lena')], { title: 'Video edit', titleNamed: true })), 'Lena · Video edit');
  const group = chat([member('human'), member('ag_lena'), member('per_anna0000001')]);
  assert.equal(chatTitle(group), 'Lena, Anna', 'an untitled group: the other members');
  assert.equal(chatSubtitle(group), '2 members');
});

test('chatTitle: a chat nobody can name – a default 1:1 whose partner was removed – gets a label, never a blank', () => {
  // A summary lists its active members only (runtime chat/summary.ts): the removed partner is gone from it.
  const left = chat([member('human')]);
  assert.equal(chatTitle(left), UNTITLED_CHAT, 'no blank row, header or "Message " placeholder');
  assert.equal(chatPartner(left), undefined, 'no partner to open');
  assert.equal(chatSubtitle(left), '');
  assert.equal(chatTitle(chat([member('human'), member('ag_lena', { leftAt: 5 })])), UNTITLED_CHAT, 'a left member names nothing');
  assert.equal(chatTitle(chat([member('human')], { title: 'Lena' })), 'Lena', 'a stored title still names it');
  assert.equal(chatTitle(chat([member('human')], { title: 'Q3 plan', titleNamed: true })), 'Q3 plan');
});

test('chatTitle: the default 1:1 of an archived agent keeps its agent name and role (agents.list leaves archived agents out)', () => {
  const before = allAgents.value;
  allAgents.value = [...before, { id: 'ag_otto', name: 'Otto', role: 'Support', archivedAt: 9 } as Agent];
  try {
    const direct = chat([member('human'), member('ag_otto')], { settings: { direct: true } });
    assert.equal(chatTitle(direct), 'Otto', 'not "Untitled chat"');
    assert.equal(chatPartner(direct)?.memberId, 'ag_otto');
    assert.equal(chatSubtitle(direct), 'Support');
    assert.equal(chatTitle(chat([member('human'), member('ag_otto')], { title: 'Refunds', titleNamed: true })), 'Otto · Refunds');
  } finally { allAgents.value = before; }
  assert.equal(chatTitle(chat([member('human'), member('ag_otto')], { settings: { direct: true } })), UNTITLED_CHAT, 'a restored or removed agent is not remembered');
});

test('a task\'s own thread is named by its task (a quest\'s to-do too), never "Untitled chat"; its composer writes about it', () => {
  const step = { id: 'task_step0000001', parentId: 'task_quest000001', title: 'Collect the receipts', status: 'open', steps: [], rev: 1 } as unknown as TaskView;
  replaceTasks([[{ id: 'task_quest000001', title: 'Tax return 2026', status: 'open', steps: [step], rev: 1 } as unknown as TaskView]], false); // the one task map (lib/task-map.ts)
  try {
    const thread = (id: string) => chat([member('human'), member('ag_lena'), member('ag_ravi')], { id, task: true }); // the runtime's mark (rebuild tasks P1)
    assert.equal(chatTitle(thread('task_quest000001')), 'Tax return 2026');
    assert.equal(chatTitle(thread('task_step0000001')), 'Collect the receipts', 'a to-do inside a quest');
    assert.equal(chatTitle(thread('task_gone0000001')), UNKNOWN_TASK, 'a task the store holds no copy of');
    assert.equal(composerPlaceholder(thread('task_step0000001')), 'Write in this task…', 'the same field inside the task (rebuild tasks P5)');
    assert.equal(composerPlaceholder(chat([member('human'), member('ag_lena', { role: 'lead' }), member('ag_ravi')], { id: 'task_step0000001', task: true })), 'Write in this task…', 'the person never picks whom to talk to: the owner answers');
    assert.equal(chatTitle(chat([member('human'), member('ag_lena')], { id: 'task_step0000001' })), 'Lena', 'an id that only looks like a task\'s is named as a chat');
    assert.equal(composerPlaceholder(chat([member('human'), member('ag_lena')])), 'Message Lena', 'a chat stays as it was');
    assert.equal(composerPlaceholder(chat([member('human'), member('ag_lena')]), true), 'Scheduled message for Lena');
  } finally { replaceTasks([], false); }
});

test('a finished task\'s thread keeps its title: done, dropped, and a part of a quest', () => {
  const row = (id: string, title: string, extra: Partial<TaskView> = {}) => ({ id, title, status: 'open', assigneeKind: 'human', steps: [], rev: 1, ...extra }) as unknown as TaskView;
  const ids = ['task_apr000000001', 'task_drop00000001', 'task_quest000002', 'task_step0000002'];
  const thread = (id: string) => chat([member('human'), member('ag_lena')], { id, task: true });
  replaceTasks([[row(ids[0], 'Lena asks: Run: echo moved'), row(ids[1], 'Book the room'), row(ids[2], 'Move office', { kind: 'quest' }), row(ids[3], 'Pack the boxes', { parentId: ids[2] })]], false);
  try {
    // the end arrives as the task's own event: it leaves the open work and the to-dos, the window still holds it
    putTask(row(ids[0], 'Lena asks: Run: echo moved', { status: 'done', rev: 2 }));
    putTask(row(ids[1], 'Book the room', { status: 'dropped', rev: 2 }));
    putTask(row(ids[3], 'Pack the boxes', { parentId: ids[2], status: 'done', rev: 2 }));
    assert.equal(chatTitle(thread(ids[0])), 'Lena asks: Run: echo moved');
    assert.equal(chatTitle(thread(ids[1])), 'Book the room');
    assert.equal(chatTitle(thread(ids[3])), 'Pack the boxes');
  } finally { for (const id of ids) dropTask(id); }
});
