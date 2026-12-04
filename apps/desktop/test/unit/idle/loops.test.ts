// Open loops (src/runtime/idle/loops.ts, round 04.12.2026 DESIGN B1) against the real task, wake and schedule services: an
// open task of mine with nothing set to bring me back is a loop; a wait, a pause, a time ahead, a running note on it (or on
// its quest) or a wake already queued on it parks it – my own check-in does not; a quest with an unfinished part is no
// loop (the part is, when it is mine), one whose parts are all done is; another agent's work is not mine; the person's line
// my turn left unanswered comes first, with who wrote it.
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { openLoops, openTasks } from '../../../src/runtime/idle/loops.ts';
import { armCheckIn } from '../../../src/runtime/idle/check-in.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { SettingsService } from '../../../src/runtime/contracts.ts';

const H = 3_600_000;

function world() {
  const h = harness(); // clock: Sat 17 Oct 2026 09:00 UTC
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: HUMAN_ID });
  const todo = (title: string, extra: Record<string, unknown> = {}) =>
    h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: HUMAN_ID, ...extra } as Parameters<typeof h.tasks.create>[0]);
  /** The wakes the giving queued (each new task wakes its owner) go: what is left is the rows alone. */
  const settled = () => h.db.run('DELETE FROM wakes');
  const ids = (agentId = 'ag_tom') => openTasks(h.services, agentId).map((task) => task.title).sort();
  return { ...h, chat, todo, settled, ids };
}

test('an open task of mine with nothing set is a loop; a wake queued on it brings me back already, my check-in does not', () => {
  const h = world();
  const task = h.todo('Send the invoices');
  assert.ok(h.services.wakes.list('ag_tom').some((wake) => wake.taskId === task.id && wake.claimedAt === undefined), 'giving it queued a wake');
  assert.deepEqual(h.ids(), [], 'its wake brings me to it: no loop yet');
  h.settled();
  assert.deepEqual(h.ids(), ['Send the invoices']);
  armCheckIn(h.services.wakes, 'ag_tom', { dueAt: h.clock.now() + 60_000, note: 'My last turn ended without <idle/>.', taskId: task.id });
  assert.deepEqual(h.ids(), ['Send the invoices'], 'the check-in is what names the loop – it does not hide it');
  assert.deepEqual(openLoops(h.services, 'ag_tom'), [{ kind: 'task', id: task.id, title: 'Send the invoices' }]);
});

test('parked work is no loop: waiting on someone, paused, or dated ahead – a time already passed is one', () => {
  const h = world();
  const waiting = h.todo('VAT rate');
  h.tasks.update(waiting.id, { status: 'waiting', waitingOn: { on: 'who', who: HUMAN_ID, why: '19 or 20 percent' } }, 'ag_tom');
  const paused = h.todo('Newsletter');
  h.tasks.pause(paused.id, HUMAN_ID);
  h.todo('Call the bank', { at: h.clock.now() + 2 * H });
  h.todo('Book the room', { at: h.clock.now() - H });
  h.settled();
  assert.equal(h.tasks.get(waiting.id)?.status, 'waiting');
  assert.notEqual(h.tasks.get(paused.id)?.status, 'open', 'a pause parks it');
  assert.deepEqual(h.ids(), ['Book the room']);
  h.clock.advance(3 * H);
  assert.deepEqual(h.ids(), ['Book the room', 'Call the bank'], 'its time came: nothing else brings me back');
});

test('a running note about the task or its quest brings me back: no loop; a note that ended does not', () => {
  const h = world();
  const task = h.todo('Look at Certum');
  const note = h.scheduler.create({ ownerId: 'ag_tom', kind: 'reminder', taskId: task.id, title: 'Certum', spec: { at: h.clock.now() + H }, payload: { note: 'Look at Certum.' } });
  h.settled();
  assert.deepEqual(h.ids(), []);
  h.scheduler.update(note.id, { active: false });
  assert.deepEqual(h.ids(), ['Look at Certum']);
  const quest = h.tasks.create({ kind: 'quest', title: 'Windows signing', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom' });
  h.tasks.update(task.id, { parentId: quest.id }, 'ag_tom');
  h.scheduler.create({ ownerId: 'ag_tom', kind: 'reminder', taskId: quest.id, title: 'Signing', spec: { at: h.clock.now() + H }, payload: { note: 'Signing round.' } });
  h.settled();
  assert.deepEqual(h.ids(), [], 'the note on its quest brings me back to its parts too');
});

test('a quest with an unfinished part is no loop – the part is, when it is mine; a quest whose parts are all done is one', () => {
  const h = world();
  const quest = h.tasks.create({ kind: 'quest', title: 'Launch', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom' });
  const leas = h.tasks.create({ title: 'Cut the video', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_lea', createdBy: 'ag_tom' });
  const mine = h.tasks.create({ title: 'Write the post', parentId: quest.id, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'ag_tom' });
  h.settled();
  assert.deepEqual(h.ids(), ['Write the post'], 'Lea\'s open part keeps the quest out; my own part is my loop');
  assert.deepEqual(h.ids('ag_lea'), ['Cut the video'], 'the part is its owner\'s loop');
  h.tasks.finish(mine.id, { status: 'done', summary: 'Posted.' }, 'ag_tom');
  h.tasks.finish(leas.id, { status: 'done', summary: 'Cut.' }, 'ag_lea');
  h.settled();
  assert.deepEqual(h.ids(), ['Launch'], 'every part done: the quest itself waits on me');
});

test('another agent\'s work is not mine; the unanswered line comes first, with who wrote it', () => {
  const h = world();
  h.tasks.create({ title: 'Lea\'s own', assigneeKind: 'agent', assigneeId: 'ag_lea', createdBy: HUMAN_ID });
  const task = h.todo('Send the invoices');
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Are the invoices out?' });
  h.settled();
  assert.deepEqual(openLoops(h.services, 'ag_tom', h.chat.id), [
    { kind: 'line', chatId: h.chat.id, who: 'Lena' },
    { kind: 'task', id: task.id, title: 'Send the invoices' },
  ]);
  assert.deepEqual(openLoops(h.services, 'ag_tom').map((loop) => loop.kind), ['task'], 'no unanswered line: tasks alone');
  assert.deepEqual(h.ids('ag_lea'), ['Lea\'s own']);
});
