// The task system end to end on the chat harness: the two commands (tools/builtin/tasks.ts: tasks.save, which the
// calls under tasks.add and tasks.update reach, and tasks.list), the one give path (tasks/give.ts – the receiver told at once, the
// giver hearing the end, "team" picked now), waits and the person's line, pause and resume, to-dos waking their quest's
// owner, and the owners (tasks/ownership.ts – no look on a timer of its own, an archived owner's work handed on,
// outage retries) and the person's ring at a to-do's `at` (tasks/due.ts).
// 04.12.2026: an ask says what it is about (A3), a give to a colleague its outcome (A4: doneWhen).
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isRestartNote } from '../../../src/runtime/agents/restart-note.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { TaskTimes } from '../../../src/runtime/tasks/due.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { agent, harness } from '../chat/harness.ts';
import { runToday } from '../tools/today.ts';

const DAY = 24 * 3600_000;

function setup() {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida', { role: 'QA' }));
  h.org.add(agent('ag_jonas', 'Jonas', { role: 'Dev' }));
  const chat = h.chats.create({ agentIds: ['ag_ida'], createdBy: HUMAN_ID });
  const ctx = (agentId = 'ag_ida', taskId?: string): ToolContext => ({
    agent: h.org.get(agentId)!, runId: 'run_1', conversationId: chat.id, mode: 'general', ...(taskId ? { taskId } : {}),
    services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {},
  });
  const run = async (name: string, args: Record<string, unknown>, context: ToolContext) => {
    const out = await runToday(taskTools, name, args as Record<string, unknown>, context);
    const text = String((out.content[0] as { text?: string }).text);
    try { return JSON.parse(text); } catch { return text; }
  };
  const wakesOf = (agentId: string) => h.wakeRows().filter((row) => row.agent_id === agentId);
  return { ...h, chat, ctx, run, wakesOf };
}

test('tasks.add for a colleague: they hear it at once, it goes into the quest of my turn\'s work, it stands in my quests', async () => {
  const h = setup();
  const mine = h.tasks.create({ conversationId: h.chat.id, title: 'Montagstest', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const out = await h.run('tasks.add', { title: 'Login-Bug nachstellen', for: 'Jonas', doneWhen: 'Der Bug ist reproduziert' }, h.ctx('ag_ida', mine.id));
  assert.equal(out.owner, 'Jonas (ag_jonas)');
  const todo = h.tasks.get(out.taskId)!;
  assert.equal(todo.parentId, mine.id);
  assert.equal(h.tasks.get(mine.id)!.kind, 'quest', 'my lone to-do that got a to-do is a quest');
  const wake = h.wakesOf('ag_jonas').find((row) => row.task_id === todo.id);
  assert.equal(wake?.reason, 'task');
  assert.match(wake?.note ?? '', /^Ida gave me "Login-Bug nachstellen"\./);
  assert.equal(h.tasks.get(mine.id)!.status, 'open', 'giving a to-do holds my own work back in nothing');
  const live = volatileSections(h.services as RuntimeServices, { agent: h.org.get('ag_ida')!, route: {} as never }).map((section) => section.text).join('\n\n');
  assert.match(live, new RegExp(`## My quests\\n- Montagstest · ${mine.id} · from the person · Jonas 1`)); // A4: work given to me says from whom
});

test('the giver hears the end with what it asked; the last to-do\'s end wakes the owner of its quest', async () => {
  const h = setup();
  const mine = h.tasks.create({ conversationId: h.chat.id, title: 'Montagstest', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const out = await h.run('tasks.add', { title: 'Testdaten', for: 'ag_jonas', doneWhen: 'Zehn Konten' }, h.ctx('ag_ida', mine.id));
  const done = await h.run('tasks.update', { id: out.taskId, status: 'done', result: 'Zehn Konten angelegt' }, h.ctx('ag_jonas', out.taskId));
  assert.equal(done.status, 'done');
  const wake = h.wakesOf('ag_ida').find((row) => row.task_id === mine.id && /a to-do of my quest/.test(row.note ?? ''));
  assert.ok(wake, 'Ida is woken on her own quest');
  assert.match(wake!.note ?? '', /Every to-do of "Montagstest" is done\.\nJonas finished \(claimed, not checked yet\) "Testdaten", a to-do of my quest "Montagstest"\.\nI had asked: Zehn Konten\nResult: Zehn Konten angelegt/);
  assert.match(String(await h.run('tasks.update', { id: mine.id, status: 'done' }, h.ctx('ag_ida', mine.id))), /result/, 'closing says what came out');
});

test('asking the person is a to-do for them: an ask without for goes to the person, the same open ask comes back once', async () => {
  const h = setup();
  const ask = { title: 'Welche Geräte?', notes: 'Ich richte die App auf den Geräten ein, die du nutzt.', ask: { type: 'choice', options: ['PC', 'Android'] } };
  const first = await h.run('tasks.add', ask, h.ctx());
  assert.match(first.owner, / \(human\)$/);
  const todo = h.tasks.get(first.taskId)!;
  assert.equal(todo.assigneeKind, 'human');
  assert.equal(todo.widget?.question, 'Welche Geräte?');
  assert.ok(h.notified.some((note) => note.kind === 'todo' && note.taskId === todo.id), 'the person is told');
  const again = await h.run('tasks.add', ask, h.ctx());
  assert.deepEqual([again.taskId, again.already], [todo.id, true]);
});

test('a wait on the person: their line in the task\'s chat wakes its owner with it and leaves it waiting; a pause holds until they resume', async () => {
  const h = setup();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Handy-Test', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const out = await h.run('tasks.update', { waiting: 'person: 7:30 oder nachmittags?' }, h.ctx('ag_ida', task.id));
  assert.equal(out.status, 'waiting');
  assert.deepEqual([h.tasks.get(task.id)!.waitingOn?.on, h.tasks.get(task.id)!.waitingOn?.who], ['who', HUMAN_ID]);
  h.chats.send({ conversationId: h.chat.id, body: 'Nachmittags, 15 Uhr.', authorId: HUMAN_ID });
  assert.equal(h.tasks.get(task.id)!.status, 'waiting', 'KI-Runde 17.11.2026: its owner moves it');
  assert.ok(h.wakesOf('ag_ida').some((row) => row.task_id === task.id), 'its owner is woken with the task');
  h.tasks.pause(task.id, HUMAN_ID);
  const paused = h.tasks.get(task.id)!;
  assert.deepEqual([paused.status, paused.waitingOn?.on, paused.waitingOn?.who], ['waiting', 'paused', HUMAN_ID], 'a pause is a kind of wait (rebuild tasks P8)');
  h.tasks.update(task.id, { status: 'open' }, HUMAN_ID);
  assert.equal(h.tasks.get(task.id)!.status, 'open');
});

test('tasks.update for: the new owner hears of it, the notes go with it; "me" takes it back', async () => {
  const h = setup();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Release-Notes', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: HUMAN_ID });
  const out = await h.run('tasks.update', { id: task.id, for: 'Jonas', notes: 'Die Liste liegt in notes/release.md', doneWhen: 'Die Release-Notes sind veröffentlicht' }, h.ctx('ag_ida', task.id));
  assert.equal(out.owner, 'Jonas (ag_jonas)');
  const given = h.tasks.get(task.id)!;
  assert.equal(given.assignedBy, 'ag_ida');
  assert.equal(given.notes, 'Die Liste liegt in notes/release.md');
  assert.ok(h.wakesOf('ag_jonas').some((row) => row.task_id === task.id && /Ida gave me "Release-Notes"/.test(row.note ?? '')));
  const back = await h.run('tasks.update', { id: task.id, for: 'me' }, h.ctx('ag_ida'));
  assert.equal(back.owner, 'me');
});

test('the app wakes nobody on a timer of its own: open work and a person\'s untouched to-do stay quiet for days', () => {
  const h = setup();
  h.tasks.create({ conversationId: h.chat.id, title: 'Wochenbericht', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida' });
  h.tasks.create({ conversationId: h.chat.id, title: 'Vertrag unterschreiben', assigneeKind: 'human', createdBy: 'ag_ida' });
  h.db.run('DELETE FROM wakes');
  h.clock.advance(3 * DAY);
  h.ownership.pass();
  assert.equal(h.wakesOf('ag_ida').length, 0, 'no look, no stall retry, no two-day nudge');
});

test('an archived owner with no successor: the person hears it once, however often the pass runs', () => {
  const h = setup();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Rechnungen', assigneeKind: 'agent', assigneeId: 'ag_jonas', createdBy: HUMAN_ID });
  h.org.get('ag_jonas')!.archivedAt = h.clock.now();
  h.db.run('DELETE FROM wakes');
  for (let pass = 0; pass < 3; pass++) { h.clock.advance(3 * DAY); h.ownership.pass(); }
  const blockers = h.notified.filter((note) => note.kind === 'blocker' && note.taskId === task.id);
  assert.equal(blockers.length, 1);
  const after = h.tasks.get(task.id)!;
  assert.deepEqual([after.status, after.waitingOn?.who], ['waiting', HUMAN_ID]);
});
