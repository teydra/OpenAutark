// One request, one bubble (08.12.2026: a fresh setup's first task showed the person's words twice, after the first fix too).
// Handing a task to an agent writes the system line "the person → Manager" into its room before the person's words stand
// there (tasks/quick.ts), so the room's very first line is not the request. The start row (ui/chat/task-start.ts) is held
// here against the lines a real room holds after quickCreate, not against a hand-picked one.
// Owns: these assertions only. Never: real engines, a model, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickCreate } from '../../../src/runtime/tasks/quick.ts';
import { startOf } from '../../../src/ui/chat/task-start.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from '../agents/fixture.ts';

const ASK = 'Write three bakery jobs for tomorrow.';

test('a request typed on the Tasks page: the hand-over line stands first, the start still draws no second bubble of the words', async () => {
  const h = setup();
  const { task } = await quickCreate(h.services, { text: ASK }, HUMAN_ID); // as the Tasks page's field sends it: no target, so "team"
  const room = h.chats.messages(task.id, { limit: 50 });
  assert.deepEqual(room.map((line) => line.kind), ['status', 'text'], 'the room a person opens: the hand-over, then their words');
  assert.deepEqual(room.filter((line) => line.body === ASK).length, 1, 'stored once');
  assert.equal(startOf(h.tasks.get(task.id)!, task.id, room), null, 'the stored line is the only bubble');
  assert.equal(startOf(h.tasks.get(task.id)!, task.id, room.slice(0, 1))?.body, ASK, 'without that line the task itself is the start');
});

test('only the words written with the task stand for it: a later message of the person is no request', async () => {
  const h = setup();
  // A task made without a first line (run again, a sign-in task): the start is the only place its notes stand in the room.
  const task = h.tasks.create({ title: 'Send the report', notes: 'To the whole team.', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: HUMAN_ID });
  const later = {
    kind: 'text' as const, authorKind: 'human' as const, authorId: HUMAN_ID, taskId: task.id, state: 'final' as const, createdAt: task.createdAt + 10 * 60_000,
  };
  assert.equal(startOf(task, task.id, [later])?.body, 'Send the report\n\nTo the whole team.');
});
