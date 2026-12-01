
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { waitingCards } from '../../../src/shared/model/waiting-cards.ts';
import { signal } from '@preact/signals';
import { syncStepCopies } from '../../../src/ui/tasks/step-copies.ts';
import type { Task, TaskView } from '../../../src/shared/model/tasks.ts';
import { waitingChatIds, rowWaitsOnYou } from '../../../src/ui/chat/waiting-marker.ts';

const now = 100;
const root = { id: 'ch_parent11', settings: {} };
const child = { id: 'ch_child111', settings: { parentId: root.id } };
const thread = { id: 'ch_thread11', settings: { parentId: child.id, anchorId: 'message' } };
const other = { id: 'ch_other111', settings: {} };
const chats = new Map([root, child, thread, other].map((chat) => [chat.id, chat]));

function waiting(id: string, conversationId?: string, patch: Partial<Task> = {}): Task {
  return {
    id, conversationId, kind: 'todo', title: 'Release notes', notes: '', status: 'waiting',
    assigneeKind: 'agent', assigneeId: 'ag_writer11', createdBy: 'ag_writer11', priority: 0,
    waitingOn: { on: 'who', who: HUMAN_ID, why: 'Ready to publish?', since: 10 },
    ledger: {}, sort: 0, rev: 1, createdAt: 1, updatedAt: 10, ...patch,
  };
}

function select(list: Task[], at = now) {
  const cards = waitingCards(list, at);
  return { cards, ids: waitingChatIds(cards, new Map(list.map((task) => [task.id, task])), chats) };
}

test('one awake card marks all its chats, including the host of a message thread or a task thread', () => {
  const origin = waiting('task_origin11', thread.id, { status: 'open', waitingOn: undefined });
  const a = waiting('task_wait1111', origin.id);
  const b = waiting('task_wait2222', other.id);
  const { cards, ids } = select([origin, a, b]);
  assert.equal(cards.length, 1);
  assert.deepEqual(new Set(cards[0].taskIds), new Set([a.id, b.id]));
  assert.deepEqual(ids, new Set([child.id, other.id]));
});

test('visible child marks itself; only its hidden marker rolls up to the parent', () => {
  const { ids } = select([waiting('task_wait1111', child.id)]);
  assert.equal(rowWaitsOnYou(ids, child, []), true);
  assert.equal(rowWaitsOnYou(ids, root, [child]), true);
  assert.equal(rowWaitsOnYou(ids, root, []), false);
  assert.equal(rowWaitsOnYou(new Set([root.id]), root, []), true);
});

test('answering, finishing and deleting clear the marker with the card; an unlinked wait has no row', () => {
  const wait = waiting('task_wait1111', child.id);
  assert.equal(select([wait]).ids.has(child.id), true);
  for (const list of [[{ ...wait, status: 'open' as const }], [{ ...wait, status: 'done' as const }], []]) {
    const { cards, ids } = select(list);
    assert.deepEqual(cards, []);
    assert.deepEqual(ids, new Set());
  }
  const orphan = select([waiting('task_wait2222')]);
  assert.equal(orphan.cards.length, 1);
  assert.equal(orphan.ids.size, 0);
});

test('Later keeps the card in Tasks but does not mark its chat until the card is awake again', () => {
  const wait = waiting('task_wait1111', child.id);
  const snoozed = [{ ...wait, waitingOn: { ...wait.waitingOn!, later: true as const, until: now + 1 } }];
  assert.equal(select(snoozed).cards[0].later, true);
  assert.equal(select(snoozed).ids.size, 0);
  assert.equal(select(snoozed, now + 1).cards[0].later, false);
  assert.equal(select(snoozed, now + 1).ids.has(child.id), true);
});

test('a chat-free task thread and a cycle do not mark any chat', () => {
  const wait = waiting('task_wait1111', 'task_chatfree');
  const unlinked = waiting('task_chatfree', undefined, { status: 'open' });
  assert.equal(select([wait, unlinked]).ids.size, 0);
  assert.equal(select([wait, { ...unlinked, conversationId: wait.id }]).ids.size, 0);
});

test('a finished or removed step does not fall back to the quest’s stale waiting copy', () => {
  const wait = waiting('task_wait1111', child.id);
  const quest: TaskView = {
    ...waiting('task_parent11', root.id, { kind: 'quest', status: 'open' }),
    steps: [wait], progress: { done: 0, total: 1 }, conversationTitle: '', running: false,
  };
  const views = signal([quest]);
  assert.equal(select(views.value.flatMap((view) => view.steps)).ids.has(child.id), true);
  syncStepCopies(views, wait.id, { ...wait, status: 'done', rev: 2 });
  assert.deepEqual(select(views.value.flatMap((view) => view.steps)).cards, []);
  assert.equal(views.value[0].progress.done, 1);
  syncStepCopies(views, wait.id);
  assert.deepEqual(views.value[0].steps, []);
});
