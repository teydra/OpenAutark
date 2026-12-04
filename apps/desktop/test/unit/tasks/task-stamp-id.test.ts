// A new task's id is a stamp (P0, 04.12.2026; runtime/tasks/create.ts syncedId): with stamps on the task and its room carry the
// stamp, an agent's <chat to="<stamp>"> lands in that room, a task spot in a line is made for the stamp and the chip is drawn
// only where the task cache has the task (a stamp no task has stays text); with stamps off the old task_ shape; a
// notification's `taskId` may be a stamp (main/host-services.ts navigateTarget).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Marked } from 'marked';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isStamp } from '../../../src/shared/stamp.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { ChatOutbox } from '../../../src/runtime/agents/chat-out.ts';
import { roomOf, threadOf } from '../../../src/runtime/tasks/thread.ts';
import { taskRefExtension, taskRefRenderer } from '../../../src/ui/tasks/task-refs.ts';
import { navigateTarget } from '../../../src/main/host-services.ts';
import { agent, harness } from '../chat/harness.ts';
import { SEED, clock, company } from '../numbers/rig.ts';

function setup(stamps: boolean) {
  const db = company(SEED);
  const h = harness({ db });
  createNumbers({ db, clock, stampIds: stamps });
  h.org.add(agent('ag_max', 'Max'));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  return { ...h, s: h.services as RuntimeServices };
}

test('stamps on: a new task\'s id is a stamp and its room has that id; a part\'s room is its task\'s', () => {
  const h = setup(true);
  const task = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  assert.ok(isStamp(task.id), task.id);
  assert.equal(roomOf(task), task.id);
  assert.equal(threadOf(h.s, task.id).id, task.id, 'the room has the task\'s id');
  const part = h.tasks.create({ title: 'Sign the build', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: 'ag_max', parentId: task.id });
  assert.ok(isStamp(part.id) && part.id !== task.id);
  assert.equal(roomOf(part), task.id);
});

test('stamps on: <chat to="<stamp>"> lands in that task\'s room', async () => {
  const h = setup(true);
  const task = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  const out = new ChatOutbox(h.s, { agentId: 'ag_max', runId: 'run_1' });
  out.segment(`<chat to="${task.id}">The certificate is ready.</chat>`, true);
  await out.done();
  assert.deepEqual(out.notes, []);
  assert.deepEqual(out.posted, [task.id]);
  const said = h.chats.messages(task.id, { limit: 50 }).find((line) => line.kind === 'text');
  assert.equal(said?.body, 'The certificate is ready.');
});

test('stamps off: the old task_ shape, room and all', () => {
  const h = setup(false);
  const task = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  assert.match(task.id, /^task_[0-9a-z]{8}$/);
  assert.equal(threadOf(h.s, task.id).id, task.id);
});

test('a chip: the spot is made for any stamp, the chip is drawn only for a task the cache has; "2.1.332" with no task stays text', () => {
  const marked = new Marked({ gfm: true, async: false });
  marked.use({ renderer: taskRefRenderer, extensions: [taskRefExtension] });
  const spots = (text: string): string[] => [...(marked.parse(text) as string).matchAll(/data-task="([^"]*)"/g)].map((match) => match[1]!);
  const h = setup(true);
  const task = h.tasks.create({ title: 'Windows code signing', assigneeKind: 'agent', assigneeId: 'ag_max', createdBy: HUMAN_ID });
  assert.deepEqual(spots(`Started ${task.id} for you, see also 2.1.332.`), [task.id, '2.1.332']);
  assert.deepEqual(spots('version 1.2.3.4 and 12.5'), [], 'a longer dotted number or two parts is no stamp');
  const chip = readFileSync(new URL('../../../src/ui/tasks/TaskChip.tsx', import.meta.url), 'utf8');
  assert.match(chip, /const task = useTask\(props\.id\);\s*if \(!task\) \{\s*if \(!props\.card\) return <>\{props\.text\}<\/>;/, 'no task in the cache: the id as plain text');
});

test('navigateTarget takes a stamp taskId; a bare stamp tag stays a chat id', () => {
  assert.deepEqual(navigateTarget({ taskId: '2.1.332' }), { taskId: '2.1.332' });
  assert.deepEqual(navigateTarget({ taskId: 'task_01jab3k9z7mx2c4q' }), { taskId: 'task_01jab3k9z7mx2c4q' });
  assert.deepEqual(navigateTarget({ tag: '2.1.332' }), { conversationId: '2.1.332' });
  assert.equal(navigateTarget({ taskId: '../etc' }), null);
});
