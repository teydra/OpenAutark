// The chat side of tasks (rebuild tasks P6, 30.11.2026): a task id in a line is a spot for its live chip (src/ui/tasks/
// task-refs.ts – bare or alone in a code span, never in a link's label or inside a word, a path's code span stays the path's),
// the chip says the state the person sees (task-state.ts), an older task card is the chip too, "Start thread" became "New
// task from this message" through the one task door, and the toast names who got it (message-task.ts receiverName).
// Owns: these assertions only. Never: a DOM, a PC or real rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Marked } from 'marked';
import { pathExtension, pathRenderer, pathTokenizer } from '../../../src/ui/workspace/path-links.ts';
import { taskRefExtension, taskRefRenderer } from '../../../src/ui/tasks/task-refs.ts';
import { TASK_STATE_WORDS, taskState } from '../../../src/ui/tasks/task-state.ts';
import { receiverName } from '../../../src/ui/chat/message-task.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';

const marked = new Marked({ gfm: true, breaks: false, async: false }, { renderer: pathRenderer, tokenizer: pathTokenizer, extensions: [pathExtension] });
marked.use({ renderer: taskRefRenderer, extensions: [taskRefExtension] });
const spots = (text: string): string[] => [...(marked.parse(text) as string).matchAll(/data-task="([^"]*)"/g)].map((match) => match[1]!);

test('a task id in a line is a spot for its chip: bare or alone in a code span – never in a link label, inside a word or a longer code span', () => {
  assert.deepEqual(spots('I started task_ab12cd34 for the venue.'), ['task_ab12cd34']);
  assert.deepEqual(spots('Two: `task_ab12cd34` and **task_zz98yx76**'), ['task_ab12cd34', 'task_zz98yx76']);
  assert.deepEqual(spots('[see task_ab12cd34](https://example.com) or mytask_ab12cd34'), [], 'a link keeps its click; inside a word is no id');
  assert.deepEqual(spots('`tasks.update {id: task_ab12cd34}` and task_short'), [], 'a longer code span is code; too short is no id');
  assert.match(marked.parse('`C:\\a\\b.md`') as string, /data-path="C:\\a\\b\.md"/, 'a path\'s code span stays the path\'s chip');
  assert.match(marked.parse('Done: task_ab12cd34') as string, /<span data-task="task_ab12cd34">task_ab12cd34<\/span>/, 'the spot holds the id as text');
});

const NOW = 1_790_000_000_000;
const view = (patch: Partial<TaskView> = {}): TaskView => ({
  id: 'task_1', kind: 'todo', title: 'Book the venue', notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_mia', createdBy: 'human',
  priority: 0, ledger: {}, sort: 0, rev: 1, createdAt: 10, updatedAt: 10, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false, ...patch,
});

test('the chip says the state the person sees: Working, Needs you, Paused, Waiting, Open, Done, Dropped', () => {
  const word = (patch: Partial<TaskView>) => TASK_STATE_WORDS[taskState(view(patch), NOW)];
  assert.equal(word({}), 'Open');
  assert.equal(word({ running: true }), 'Working');
  assert.equal(word({ status: 'waiting', waitingOn: { on: 'who', who: 'human', why: 'Which hall?', since: 1 } }), 'Needs you');
  assert.equal(word({ status: 'waiting', waitingOn: { on: 'who', who: 'ag_tom', why: 'The quote', since: 1 } }), 'Waiting');
  assert.equal(word({ status: 'waiting', waitingOn: { on: 'paused', who: 'human', why: 'Paused', since: 1 } }), 'Paused');
  assert.equal(word({ status: 'done' }), 'Done');
  assert.equal(word({ status: 'dropped' }), 'Dropped');
  const mine = { assigneeKind: 'human' as const, assigneeId: undefined, createdBy: 'ag_mia', widget: { type: 'confirm' as const } };
  assert.equal(word({ steps: [view({ id: 'task_2', ...mine })] }), 'Needs you', 'an open part of the person that is due');
  assert.equal(word({ steps: [view({ id: 'task_2', ...mine, at: NOW + 3 * 86_400_000 })] }), 'Open', 'a part of theirs for a later day waits');
});

test('the toast names who got the task: its agent owner, else the assistant that sorts it, else the person', () => {
  const name = (id: string) => ({ ag_mia: 'Mia', ag_max: 'Max' })[id] ?? id;
  assert.equal(receiverName({ tasks: [view({ assigneeId: 'ag_max' })] }, name), 'Max');
  assert.equal(receiverName({ tasks: [view({ assigneeKind: 'human', assigneeId: undefined })], assistantId: 'ag_mia' }, name), 'Mia');
  assert.equal(receiverName({ tasks: [view({ assigneeKind: 'human', assigneeId: undefined })] }, name), 'You');
});

test('wiring: an older task card is the chip, a rendered text draws its spots, the menu offers "New task from this message" through tasks.addLine', () => {
  const src = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  assert.match(src('chat/MessageItem.tsx'), /<TaskChip id=\{message\.taskId\} text=\{message\.body\} card \/>/);
  assert.doesNotMatch(src('chat/MessageItem.tsx'), /ThreadLink|threadsByAnchor/, 'no reply line under a message');
  assert.match(src('blocks/markdown.tsx'), /useTaskChips\(root, html\)/);
  assert.match(src('blocks/markdown.tsx'), /ADD_ATTR: \[[^\]]*'data-task'/, 'the sanitizer keeps the spot');
  assert.match(src('chat/MessageActions.tsx'), /label: t\('chat\.taskFromMessage'\), onSelect: \(\) => void newTaskFrom\(message\)/);
  assert.doesNotMatch(src('chat/MessageActions.tsx'), /Start thread|Open thread/);
  assert.match(src('chat/message-task.ts'), /rpc\.call\('tasks\.addLine', \{ text: '', clientId: `msg-\$\{message\.id\}`, from: \{ message: message\.id \} \}\)/);
  assert.match(src('lib/shell-state.ts'), /export type ChatPanel = 'details';/, 'no thread panel');
});
