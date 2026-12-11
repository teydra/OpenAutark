// "Waits for you: allow a step" (09.12.2026, task 24.1.16: Sara's Gerda case on 0.3.42 – the work task said only "open"
// while its step waited for the person's click on a card elsewhere). The line comes from the pending ask itself – the open
// to-do that names the work task (ledger.askedFor) – never from a status stored on the work task, and one tap on it opens
// that to-do's card. When the ask ends (answered, declined, released) the line is gone with it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { dropTask, putTask } from '../../../src/ui/lib/task-map.ts';
import { askFor, WAITS_FOR_YOU } from '../../../src/ui/tasks/asks.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { MODEL_LIMIT_TITLE, MODEL_MISSED_TITLE, modelLimitLine, modelMissedOf } from '../../../src/ui/chat/model-limit.ts';
import { roomLine, stateLine } from '../../../src/ui/tasks/waiting.ts';

const names = (id: string) => ({ ag_tom: 'Tom' } as Record<string, string>)[id] ?? id;
const NOW = new Date(2026, 11, 9, 12, 0).getTime();

function view(id: string, extra: Partial<TaskView> = {}): TaskView {
  return {
    id, kind: 'todo', title: id, notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human', priority: 0,
    ledger: {}, sort: 0, rev: 1, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...extra,
  } as TaskView;
}
/** The person's to-do for Tom's step in `work`. */
const card = (id: string, work: string, extra: Partial<TaskView> = {}) => view(id, { assigneeKind: 'human', assigneeId: undefined, createdBy: 'system', ledger: { askedFor: work }, ...extra });

test('the line is exactly "Waits for you: allow a step"', () => {
  assert.equal(WAITS_FOR_YOU, 'Waits for you: allow a step');
});

test('a work task has an ask while an open to-do names it; the answer, a decline or a release ends it', () => {
  putTask(view('task_work0001'));
  assert.equal(askFor('task_work0001'), undefined, 'no ask, no line');
  putTask(card('task_card0001', 'task_work0001'));
  assert.equal(askFor('task_work0001'), 'task_card0001', 'one tap goes to this card');
  assert.equal(askFor('task_other001'), undefined, 'another task is not waiting');
  putTask(card('task_card0001', 'task_work0001', { status: 'done', rev: 2 }));
  assert.equal(askFor('task_work0001'), undefined, 'answered: the line goes by itself');
  putTask(card('task_card0002', 'task_work0001'));
  assert.equal(askFor('task_work0001'), 'task_card0002');
  putTask(card('task_card0002', 'task_work0001', { status: 'dropped', rev: 2 }));
  assert.equal(askFor('task_work0001'), undefined, 'declined: gone');
  putTask(card('task_card0003', 'task_work0001'));
  dropTask('task_card0003');
  assert.equal(askFor('task_work0001'), undefined, 'removed: gone');
});

test('the task detail and the chat header say it where they said "open" or "Tom has it"', () => {
  const work = view('task_work0001');
  assert.equal(stateLine(work, names, NOW, undefined, false, true), WAITS_FOR_YOU);
  assert.equal(roomLine(work, names, NOW, undefined, false, true), WAITS_FOR_YOU);
  assert.equal(stateLine(work, names, NOW), 'Tom has it', 'without an ask it reads as before');
  assert.equal(stateLine(view('task_done001', { status: 'done', completedAt: NOW }), names, NOW, undefined, false, true).startsWith('Done'), true, 'a finished task never waits');
});

test('the run bar, Team and Work say it too: a run whose task has an open ask waits, it does not "run"', async () => {
  const { doingText, lineText } = await import('../../../src/ui/chat/live-text.ts');
  putTask(view('task_work0002'));
  const run = { step: 'Running echo moved', note: 'shell.exec', taskId: 'task_work0002' };
  assert.equal(lineText(run), 'Running echo moved', 'no ask: what it does');
  putTask(card('task_card0009', 'task_work0002'));
  assert.equal(lineText(run), WAITS_FOR_YOU, 'held for Allow once: the bar line says so');
  assert.equal(doingText(run), WAITS_FOR_YOU, 'AgentProfile, WorkNow and team/model.ts read doingText');
  assert.equal(lineText({ ...run, taskId: 'task_other002' }), 'Running echo moved', 'another task\'s ask is not this run\'s');
  putTask(card('task_card0009', 'task_work0002', { status: 'done', rev: 2 }));
  assert.equal(lineText(run), 'Running echo moved', 'answered: back to what it does');
});

/** Tom's own failed line that carries the stored model limit (what an Ollama model that is too small leaves in the room). */
const limitLine = { id: 'msg_limit001', authorId: 'ag_tom', authorKind: 'agent', kind: 'text', state: 'failed', silent: false, meta: { modelContextRequired: 49621 } } as unknown as Message;
/** What chat-face.tsx chatSubtitle shows for an open task: the model-limit line, else the room line (with the ask when one waits). */
const header = (work: TaskView, latest: Message | undefined, asking: boolean) => modelLimitLine(work, latest, asking) ?? roomLine(work, names, NOW, undefined, false, asking);

test('header: an old model-limit failure alone still says the model is too small', () => {
  const work = view('task_limit0001');
  assert.equal(header(work, limitLine, false), MODEL_LIMIT_TITLE);
  assert.equal(header(work, undefined, false), 'Tom has it', 'no failed line: the task state');
  assert.equal(header(work, { ...limitLine, authorId: 'ag_ben' } as Message, false), 'Tom has it', 'a line of someone else is not the failure');
});

test('3.4.60 header: the chosen model did not run and a too-small one stood in – the header says that, never "too small" again', () => {
  const missed = { ...limitLine, meta: { ...limitLine.meta, modelMissed: 'Claude Haiku 5.5: no account of it can run now (paused until 12:59)' } } as Message;
  assert.equal(header(view('task_miss0001'), missed, false), MODEL_MISSED_TITLE);
  assert.equal(modelMissedOf(missed), 'Claude Haiku 5.5: no account of it can run now (paused until 12:59)', 'the card shows the reason');
  assert.equal(modelMissedOf(limitLine), undefined);
});

test('header: a pending permission ask alone says "Waits for you: allow a step"', () => {
  assert.equal(header(view('task_ask0001'), undefined, true), WAITS_FOR_YOU);
});

test('header: an old model-limit failure AND a pending permission ask – the ask wins (#478 merge fix)', () => {
  const work = view('task_both0001');
  assert.equal(modelLimitLine(work, limitLine, true), undefined, 'the old failure does not hide the ask');
  assert.equal(header(work, limitLine, true), WAITS_FOR_YOU);
  // The same task once the ask is answered: the old failure is the latest line again.
  assert.equal(header(work, limitLine, false), MODEL_LIMIT_TITLE);
});
