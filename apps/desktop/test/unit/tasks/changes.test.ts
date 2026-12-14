// The change log of a task (ledger.changes, runtime/tasks/changes.ts): a close, move or hand-over leaves one entry (who,
// when, before and after of the fields that changed); notes, plan and facts leave none; 10 entries, 24 hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

const HOUR = 3600_000;

function setup() {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida', { role: 'QA' }));
  h.org.add(agent('ag_jonas', 'Jonas', { role: 'Dev' }));
  const chat = h.chats.create({ agentIds: ['ag_ida'], createdBy: HUMAN_ID });
  const todo = h.tasks.create({ conversationId: chat.id, title: 'Release the memory', assigneeKind: 'human', createdBy: 'ag_ida', at: h.clock.now() + 2 * HOUR, widget: { type: 'confirm', instructions: 'Release' } });
  return { ...h, chat, todo };
}

test('an agent that closes a to-do leaves one entry with the values before and after; a line of notes or facts leaves none', () => {
  const h = setup();
  h.tasks.update(h.todo.id, { notes: 'More detail', fact: 'Looked at it' }, 'ag_ida');
  assert.equal(h.tasks.get(h.todo.id)!.ledger.changes, undefined, 'working text is not logged');
  h.clock.advance(1000);
  h.tasks.finish(h.todo.id, { status: 'done', summary: 'No longer needed' }, 'ag_ida');
  const changes = h.tasks.get(h.todo.id)!.ledger.changes!;
  assert.equal(changes.length, 1);
  assert.equal(changes[0]!.by, 'ag_ida');
  assert.equal(changes[0]!.kind, 'finish');
  assert.equal(changes[0]!.before.status, 'open');
  assert.equal(changes[0]!.after.status, 'done');
  assert.ok(changes[0]!.after.completedAt, 'the end time is part of it');
  assert.equal(changes[0]!.before.completedAt, null, 'it had none');
  assert.equal(changes[0]!.after.at, undefined, 'the unchanged time is not in it');
});

test('the log keeps 10 entries and 24 hours', () => {
  const h = setup();
  for (let i = 0; i < 14; i++) { h.clock.advance(1000); h.tasks.update(h.todo.id, { priority: i % 2 === 0 ? 1 : 0 }, 'ag_ida'); }
  assert.equal(h.tasks.get(h.todo.id)!.ledger.changes!.length, 10);
  h.clock.advance(25 * HOUR);
  h.tasks.update(h.todo.id, { priority: 2 }, 'ag_ida');
  assert.equal(h.tasks.get(h.todo.id)!.ledger.changes!.length, 1, 'the old ones went with the next write');
});
